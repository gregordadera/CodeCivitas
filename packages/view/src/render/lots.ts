/**
 * Lots for dragging a building in the build mode: which lot lies under the pointer, and what the preview of
 * a drag consists of. Pure numbers on the city package, no GPU; `three/drag.ts` draws the picture.
 *
 * What the package knows about lots, and what it does not:
 * - Every building stands on a lot of its district: its footprint (`lot`), one of six square sizes.
 * - Brownfields (`brownfields`): lots a removed type left behind.
 * - Free building land (15 to 25 % of a district's field, and the gaps of the packing) is **not** in the package: it
 *   is what is left of the building field in the city plan. A window asks the server for the free squares
 *   (`lots.free`) and snaps to them itself; here such ground is a point with its district and no lot.
 */

import { NodeKind, type CityPackage } from "@codecivitas/core";
import type { CityIndex } from "./city-index.js";
import type { Ray } from "./math.js";
import { nodeAtGround, pickRay, type PickOptions } from "./pick.js";
import type { DragPreviewState, LotHit } from "./types.js";

/** A square of ground in world metres: corner and size. */
export interface GroundLot {
  x: number;
  z: number;
  w: number;
  d: number;
}

/** The district a node stands in: itself if it is one, else the nearest district above it; -1 if there is none. */
export function districtOfNode(city: CityPackage, node: number): number {
  for (let i = node; i >= 0 && i < city.nodeCount; i = city.parent[i]!) {
    if (city.kind[i] === NodeKind.District) return i;
    if (city.kind[i] === NodeKind.City) return -1;
  }
  return -1;
}

/** The lot of a node as the package has it. */
export function lotOf(city: CityPackage, node: number): GroundLot {
  const o = node * 4;
  return { x: city.lot[o]!, z: city.lot[o + 1]!, w: city.lot[o + 2]!, d: city.lot[o + 3]! };
}

/** The brownfield that contains a ground point, or null. */
export function brownfieldAt(city: CityPackage, x: number, z: number): GroundLot | null {
  const b = city.stage === "full" ? city.brownfields : undefined;
  if (!b) return null;
  for (let k = 0; k + 3 < b.length; k += 4) {
    if (x >= b[k]! && z >= b[k + 1]! && x <= b[k]! + b[k + 2]! && z <= b[k + 1]! + b[k + 3]!) return { x: b[k]!, z: b[k + 1]!, w: b[k + 2]!, d: b[k + 3]! };
  }
  return null;
}

/**
 * The lot a pointer ray meets (`CityRenderer.pickLot`): the footprint of the building it hits, the brownfield on the
 * ground there, or the ground point with its district. Null towards the sky and outside the land. A tile drawn as
 * far-view blocks has no single buildings: there the ray answers with the ground.
 */
export function lotHit(index: CityIndex, ray: Ray, options: PickOptions = {}): LotHit | null {
  const { city } = index;
  const hit = pickRay(index, ray, options);
  if (hit && hit.surface === "building") {
    const lot = lotOf(city, hit.node);
    return { district: districtOfNode(city, hit.node), ...lot, occupant: hit.node, at: { x: ray.ox + ray.dx * hit.t, z: ray.oz + ray.dz * hit.t } };
  }
  // The ground under the pointer; under a far-view block the point where the ray enters it.
  let x: number;
  let z: number;
  if (ray.dy < -1e-9 && ray.oy > 0) {
    const t = -ray.oy / ray.dy;
    x = ray.ox + ray.dx * t;
    z = ray.oz + ray.dz * t;
  } else if (hit) {
    x = ray.ox + ray.dx * hit.t;
    z = ray.oz + ray.dz * hit.t;
  } else return null;
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const ground = nodeAtGround(index, x, z, options.states);
  if (ground < 0) return null;
  const district = districtOfNode(city, ground);
  const brown = district >= 0 ? brownfieldAt(city, x, z) : null;
  if (brown) return { district, ...brown, occupant: null, at: { x, z } };
  return { district, x, z, w: 0, d: 0, occupant: null, at: { x, z } };
}

const SAME = 0.01;

/** The building of the same district as `node` whose lot has this corner; -1 if none stands there. */
export function buildingAtCorner(city: CityPackage, node: number, x: number, z: number): number {
  const parent = city.parent[node]!;
  if (parent < 0) return -1;
  const end = city.subtreeEnd[parent]!;
  for (let c = parent + 1; c < end; c = city.subtreeEnd[c]!) {
    if (c === node || city.kind[c] !== NodeKind.Building) continue;
    if (Math.abs(city.lot[c * 4]! - x) < SAME && Math.abs(city.lot[c * 4 + 1]! - z) < SAME) return c;
  }
  return -1;
}

/** The buildings `node` could trade lots with: the same district, the same footprint. At most `max`. */
export function swapPartners(city: CityPackage, node: number, max = Infinity): number[] {
  const out: number[] = [];
  const parent = city.parent[node]!;
  if (parent < 0 || city.kind[node] !== NodeKind.Building) return out;
  const w = city.lot[node * 4 + 2]!;
  const d = city.lot[node * 4 + 3]!;
  const end = city.subtreeEnd[parent]!;
  for (let c = parent + 1; c < end && out.length < max; c = city.subtreeEnd[c]!) {
    if (c === node || city.kind[c] !== NodeKind.Building) continue;
    if (Math.abs(city.lot[c * 4 + 2]! - w) < SAME && Math.abs(city.lot[c * 4 + 3]! - d) < SAME) out.push(c);
  }
  return out;
}

/** How a frame on the ground is drawn (`DragMark.style`). */
export const MarkStyle = {
  /** A free lot the building could move to: a thin frame. */
  Free: 0,
  /** A building it could swap with: a thin frame around its foot. */
  Partner: 1,
  /** The lot the building left: corners only. */
  Home: 2,
  /** The target of a move or a swap: a strong frame. */
  Target: 3,
  /** Nothing would happen here: a frame with a cross, in the warning colour. */
  Blocked: 4,
  /** A move across a district border: a dashed frame (what is planned is dashed). */
  Dashed: 5,
  /** An area of ground a plan speaks of, a district that would grow or be new: a thin dashed line, nothing inside. */
  Area: 6,
  /** A brownfield a lens points at (lens Changes: left by this analysis): a frame, and a dashed one inside it. */
  Brownfield: 7,
  /**
   * Not a frame: a quiet dashed arrow on the ground (`PreviewArrow`, a building that makes room). The layer writes its
   * start and tip where a frame has its centre and size.
   */
  Arrow: 8,
} as const;

export interface DragMark extends GroundLot {
  style: number;
}

export interface DragGhost {
  /** The building whose form and colour the ghost has. */
  node: number;
  /** Corner of the lot it stands on. */
  x: number;
  z: number;
  /** Hatched in the warning colour: it cannot stand here. */
  blocked: boolean;
}

/** Everything the preview of a drag shows (`CityRenderer.dragPreview`). */
export interface DragPicture {
  node: number;
  state: DragPreviewState;
  ghosts: DragGhost[];
  /** The dashed outline of the building's volume at a target across a district border. */
  outline: (GroundLot & { height: number }) | null;
  marks: DragMark[];
  /** Buildings that leave their place while the picture shows: their ghosts stand elsewhere. */
  hidden: number[];
}

/** At most this many frames on the ground: a district rarely has more lots, and one small buffer holds them. */
export const DRAG_MARKS_MAX = 512;

/**
 * What the preview of a drag shows: `node` dragged to the lot with corner `target`. With `free` given, the frames of
 * where it could go come first (free lots as the server listed them, then the buildings of the same footprint in
 * its district), so a long list never crowds out the frame of the target; without it there are none of them (a move
 * that waits for its answer). A target that is the building's own lot shows no ghost.
 */
export function dragPicture(city: CityPackage, node: number, target: { x: number; z: number }, state: DragPreviewState, free?: ReadonlyArray<GroundLot> | null): DragPicture | null {
  if (!Number.isInteger(node) || node <= 0 || node >= city.nodeCount || city.kind[node] !== NodeKind.Building) return null;
  if (!Number.isFinite(target.x) || !Number.isFinite(target.z)) return null;
  const own = lotOf(city, node);
  const home = Math.abs(target.x - own.x) < SAME && Math.abs(target.z - own.z) < SAME;
  const picture: DragPicture = { node, state, ghosts: [], outline: null, marks: [], hidden: [] };
  const partner = state === "swap" && !home ? buildingAtCorner(city, node, target.x, target.z) : -1;

  const room = DRAG_MARKS_MAX - 3;
  for (const lot of free ?? []) {
    if (picture.marks.length >= room) break;
    if (![lot.x, lot.z, lot.w, lot.d].every(Number.isFinite) || lot.w <= 0 || lot.d <= 0) continue;
    // The target has a frame of its own.
    if (!home && state === "ok" && Math.abs(lot.x - target.x) < SAME && Math.abs(lot.z - target.z) < SAME) continue;
    picture.marks.push({ x: lot.x, z: lot.z, w: lot.w, d: lot.d, style: MarkStyle.Free });
  }
  if (free) {
    for (const b of swapPartners(city, node, room - picture.marks.length)) {
      if (b !== partner) picture.marks.push({ ...lotOf(city, b), style: MarkStyle.Partner });
    }
  }
  picture.marks.push({ ...own, style: MarkStyle.Home });
  if (home) return picture;

  const at = { x: target.x, z: target.z, w: own.w, d: own.d };
  if (state === "other-district") {
    picture.outline = { ...at, height: city.height[node]! };
    picture.marks.push({ ...at, style: MarkStyle.Dashed });
    return picture;
  }
  if (state === "blocked") {
    const blocker = buildingAtCorner(city, node, target.x, target.z);
    if (blocker >= 0) {
      // On the lot of another building, that one is hatched: it is what stands in the way, and a ghost of the
      // dragged building would be hidden inside it.
      picture.ghosts.push({ node: blocker, x: target.x, z: target.z, blocked: true });
      picture.marks.push({ ...lotOf(city, blocker), style: MarkStyle.Blocked });
      return picture;
    }
  }
  picture.ghosts.push({ node, x: target.x, z: target.z, blocked: state === "blocked" });
  picture.marks.push({ ...at, style: state === "blocked" ? MarkStyle.Blocked : MarkStyle.Target });
  if (partner >= 0) {
    // The city after the swap: each stands as a ghost on the lot of the other, and neither where it was.
    picture.ghosts.push({ node: partner, x: own.x, z: own.z, blocked: false });
    picture.hidden.push(node, partner);
    picture.marks[picture.marks.length - 2] = { ...own, style: MarkStyle.Target };
  }
  return picture;
}
