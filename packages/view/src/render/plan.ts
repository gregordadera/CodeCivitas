/**
 * The preview of a proposal in the city (`CityRenderer.planPreview`): what the city would look like after the
 * planned change, without changing the city. Pure numbers on the city package, no GPU; the picture is drawn by the
 * layer that draws the preview of a drag (`three/drag.ts`).
 *
 * A `PlanPreview` says what happens to which building, in the words of a plan; the view derives it from the preview
 * of a proposal (`app/proposal-city.ts`). `planPicture` turns it into ghosts, dashed boxes, frames and words:
 *
 *   arrivals   a ghost on the lot the preview names; hatched and with a dashed frame where the lot is an estimate;
 *              hatched in the warning colour on a crossed frame where it cannot stand as planned (a name clash)
 *   leaving    the building itself as a pale ghost with the dashed outline of its volume and corners on its lot
 *   touched    a thin frame around the foot of a building the change reaches (it refers to what goes)
 *   outlines   no lot is known: the dashed outline of the volume in the middle of the target district, and a thin
 *              dashed line around that district
 *   areas      the lot a district would have after the steps (it grows, or is new): a thin dashed line, an estimate
 *   floors     a floor of the opened building that goes, or one that would come: a dashed box at its height
 *   labels     a few words at a building: "Old → New"
 *   room       a building of a full district that makes room (it would stand elsewhere in the field of its district
 *              after the steps, an estimate): at its lot now the dashed outline of its volume and corners, at the new
 *              lot a hatched ghost on a dashed frame, and a quiet dashed arrow on the ground from the one to the other
 */

import type { CityPackage } from "@codecivitas/core";
import { lotOf, MarkStyle, type GroundLot } from "./lots.js";
import type { Vec3 } from "./math.js";
import {
  BoxLook,
  GhostLook,
  isBuilding,
  PREVIEW_ARROWS_MAX,
  PREVIEW_BOXES_MAX,
  PREVIEW_GHOSTS_MAX,
  PREVIEW_LABELS_MAX,
  type PreviewArrow,
  type PreviewPicture,
} from "./preview.js";

export interface PlanArrival {
  /** The building that would stand there, or the one a new building comes from (a split): form and colour. */
  node: number;
  /** Corner of the lot in world metres. */
  x: number;
  z: number;
  /** The lot is an estimate: the layout after the steps, not a lot that is free now. */
  estimate?: boolean;
  /** As planned the building cannot stand there: the target already has a type of its name. Shown before `estimate`. */
  conflict?: boolean;
  /** Footprint and height where they are not those of `node` (a part of a split): metres. */
  w?: number;
  d?: number;
  height?: number;
  /** A word at the ghost, e.g. the name the building would have. */
  label?: string;
}

/** A building that would stand somewhere in `district`, a place the preview does not name. */
export interface PlanOutline {
  node: number;
  /** Node index of the target district. */
  district: number;
}

/** A floor of a building: `leaves` an existing one (its span in metres), `arrives` one on top of the body. */
export interface PlanFloor {
  node: number;
  bottom: number;
  top: number;
  kind: "leaves" | "arrives";
}

export interface PlanLabel {
  node: number;
  text: string;
  /** Metres above the ground, at the side of the building that faces south; default: above its roof. */
  height?: number;
}

/**
 * A building that makes room for the buildings of a plan: it would stand on the lot with corner `x`, `z` after the
 * steps (an estimate, `PreviewGroundChange.room`). `w`, `d` where the lot is not its footprint now.
 */
export interface PlanRoom {
  node: number;
  x: number;
  z: number;
  w?: number;
  d?: number;
}

/** What a proposal would change in the city (`CityRenderer.planPreview`). All lists may be empty. */
export interface PlanPreview {
  arrivals: PlanArrival[];
  /** Buildings that go away: removed, or moved elsewhere. */
  leaving: number[];
  /** Buildings the change reaches without moving them: they refer to what goes. */
  touched: number[];
  outlines: PlanOutline[];
  /** Lots of districts after the steps, where they differ from now: an estimate of the layout. */
  areas: GroundLot[];
  floors: PlanFloor[];
  labels: PlanLabel[];
  /** Buildings that make room in their district (optional; absent: none). Drawn after arrivals and departures. */
  room?: PlanRoom[];
}

/** The picture of a plan, and what it had to leave out. */
export interface PlanPicture extends PreviewPicture {
  /** Buildings that go away and are not drawn as ghosts (more than the layer holds): they keep corners on their lot. */
  omitted: number;
  /** Buildings that make room, as drawn (with a ghost, or with a box where the layer ran out of ghosts), and their ghosts. */
  room: number;
  roomGhosts: number;
}

/**
 * The arrow of a building that makes room: from the middle of its lot now to the edge of its new lot, where the
 * ghost stands (the tip stays outside the ghost, so it can be seen). Into the middle when the edge is too close to
 * leave a visible arrow; null when the lots have the same middle.
 */
export function roomArrow(from: GroundLot, to: GroundLot): PreviewArrow | null {
  const x0 = from.x + from.w / 2;
  const z0 = from.z + from.d / 2;
  const cx = to.x + to.w / 2;
  const cz = to.z + to.d / 2;
  const dx = cx - x0;
  const dz = cz - z0;
  const length = Math.hypot(dx, dz);
  if (!(length > 0.5)) return null;
  // Where the line from the old middle meets the new lot (slab method on the rectangle, from its side).
  const enter = (lo: number, hi: number, p: number, d: number): [number, number] => {
    if (Math.abs(d) < 1e-9) return p >= lo && p <= hi ? [-Infinity, Infinity] : [Infinity, -Infinity];
    const a = (lo - p) / d;
    const b = (hi - p) / d;
    return a < b ? [a, b] : [b, a];
  };
  const [ax, bx] = enter(to.x, to.x + to.w, x0, dx);
  const [az, bz] = enter(to.z, to.z + to.d, z0, dz);
  const t = Math.max(0, Math.max(ax, az));
  const reach = Math.min(bx, bz);
  // A little before the edge; the whole way to the middle when that leaves less than 2.5 m of arrow.
  const tip = t <= reach && t * length - 0.6 >= 2.5 ? t - 0.6 / length : 1;
  return { x0, z0, x1: x0 + dx * tip, z1: z0 + dz * tip };
}

const SAME = 0.01;
const finite = (...v: number[]) => v.every(Number.isFinite);
/** Marks of a plan at most: far below the buffer, so the frames of a lens keep their room. */
const PLAN_MARKS_MAX = 512;
/** How far above a roof the words of a plan stand, in metres. */
const LABEL_LIFT = 1.2;

function roofAnchor(city: CityPackage, node: number, lot: GroundLot = lotOf(city, node), height = city.height[node]!): Vec3 {
  return [lot.x + lot.w / 2, height + LABEL_LIFT, lot.z + lot.d / 2];
}

/**
 * What the preview of a plan shows. Arrivals come before departures when the layer runs out of ghosts: where a
 * building would stand is what the user asked to see. Returns null for a plan that shows nothing.
 */
export function planPicture(city: CityPackage, plan: PlanPreview | null | undefined): PlanPicture | null {
  if (!plan || city.stage !== "full") return null;
  const picture: PlanPicture = { ghosts: [], boxes: [], marks: [], hidden: [], labels: [], omitted: 0, room: 0, roomGhosts: 0 };
  const mark = (lot: GroundLot, style: number) => {
    if (picture.marks.length < PLAN_MARKS_MAX) picture.marks.push({ x: lot.x, z: lot.z, w: lot.w, d: lot.d, style });
  };
  const box = (lot: GroundLot, bottom: number, top: number, look: number) => {
    if (picture.boxes.length < PREVIEW_BOXES_MAX && top > bottom) picture.boxes.push({ x: lot.x, z: lot.z, w: lot.w, d: lot.d, bottom, top, look });
  };
  const label = (text: string, anchor: Vec3) => {
    if (picture.labels.length < PREVIEW_LABELS_MAX && text !== "") picture.labels.push({ node: 0, text, anchor });
  };

  // Areas first: they lie under every other frame.
  for (const a of plan.areas) if (finite(a.x, a.z, a.w, a.d) && a.w > 0 && a.d > 0) mark(a, MarkStyle.Area);

  const leaving = [...new Set(plan.leaving)].filter((n) => isBuilding(city, n));
  const gone = new Set(leaving);
  for (const n of new Set(plan.touched)) if (isBuilding(city, n) && !gone.has(n)) mark(lotOf(city, n), MarkStyle.Partner);

  for (const a of plan.arrivals) {
    if (!isBuilding(city, a.node) || !finite(a.x, a.z)) continue;
    const own = lotOf(city, a.node);
    const lot = { x: a.x, z: a.z, w: a.w !== undefined && a.w > 0 ? a.w : own.w, d: a.d !== undefined && a.d > 0 ? a.d : own.d };
    const height = a.height !== undefined && a.height > 0 ? a.height : city.height[a.node]!;
    // Its own lot as the target: nothing would change there.
    if (a.w === undefined && Math.abs(lot.x - own.x) < SAME && Math.abs(lot.z - own.z) < SAME) continue;
    if (picture.ghosts.length < PREVIEW_GHOSTS_MAX) {
      const sized = a.w !== undefined || a.d !== undefined || a.height !== undefined;
      const look = a.conflict ? GhostLook.Blocked : a.estimate ? GhostLook.Estimate : GhostLook.Arrives;
      picture.ghosts.push({ node: a.node, x: lot.x, z: lot.z, look, ...(sized ? { w: lot.w, d: lot.d, height } : {}) });
    } else box(lot, 0, height, a.estimate ? BoxLook.Estimate : BoxLook.Planned);
    // A clash is the stronger word: the crossed frame of "nothing would happen here" (the drag knows it too).
    mark(lot, a.conflict ? MarkStyle.Blocked : a.estimate ? MarkStyle.Dashed : MarkStyle.Target);
    if (a.label) label(a.label, roofAnchor(city, a.node, lot, height));
  }

  for (const o of plan.outlines) {
    if (!isBuilding(city, o.node) || !Number.isInteger(o.district) || o.district <= 0 || o.district >= city.nodeCount) continue;
    const district = lotOf(city, o.district);
    const own = lotOf(city, o.node);
    // Where in the district is not known: its middle, and a line around the district says "somewhere in here".
    const at = { x: district.x + (district.w - own.w) / 2, z: district.z + (district.d - own.d) / 2, w: own.w, d: own.d };
    mark(district, MarkStyle.Area);
    mark(at, MarkStyle.Dashed);
    box(at, 0, Math.max(0.5, city.height[o.node]!), BoxLook.Planned);
  }

  for (const n of leaving) {
    const own = lotOf(city, n);
    mark(own, MarkStyle.Home);
    if (picture.ghosts.length >= PREVIEW_GHOSTS_MAX) {
      picture.omitted++;
      continue;
    }
    picture.ghosts.push({ node: n, x: own.x, z: own.z, look: GhostLook.Leaves });
    picture.hidden.push(n);
    box(own, 0, Math.max(0.5, city.height[n]!), BoxLook.Leaves);
  }

  // Buildings that make room: after what the plan itself moves, so a full layer gives way to them first.
  const taken = new Set<number>([...gone, ...plan.arrivals.map((a) => a.node)]);
  const arrows: PreviewArrow[] = [];
  for (const r of plan.room ?? []) {
    if (!isBuilding(city, r.node) || taken.has(r.node) || !finite(r.x, r.z)) continue;
    taken.add(r.node);
    const now = lotOf(city, r.node);
    const lot = { x: r.x, z: r.z, w: r.w !== undefined && r.w > 0 ? r.w : now.w, d: r.d !== undefined && r.d > 0 ? r.d : now.d };
    if (Math.abs(lot.x - now.x) < SAME && Math.abs(lot.z - now.z) < SAME) continue;
    const height = Math.max(0.5, city.height[r.node]!);
    picture.room++;
    // Where it stands now: corners and the dashed outline of its volume. Where it would stand: a hatched ghost (an
    // estimate) on a dashed frame; with no ghost left, the dashed box of an estimate, and the building stays.
    mark(now, MarkStyle.Home);
    mark(lot, MarkStyle.Dashed);
    if (picture.ghosts.length < PREVIEW_GHOSTS_MAX) {
      const sized = r.w !== undefined || r.d !== undefined;
      picture.ghosts.push({ node: r.node, x: lot.x, z: lot.z, look: GhostLook.Estimate, ...(sized ? { w: lot.w, d: lot.d } : {}) });
      picture.hidden.push(r.node);
      picture.roomGhosts++;
      box(now, 0, height, BoxLook.Leaves);
    } else box(lot, 0, height, BoxLook.Estimate);
    const arrow = arrows.length < PREVIEW_ARROWS_MAX ? roomArrow(now, lot) : null;
    if (arrow) arrows.push(arrow);
  }
  if (arrows.length > 0) picture.arrows = arrows;

  for (const f of plan.floors) {
    if (!isBuilding(city, f.node) || !finite(f.bottom, f.top)) continue;
    box(lotOf(city, f.node), f.bottom, f.top, f.kind === "leaves" ? BoxLook.Leaves : BoxLook.Floor);
  }

  for (const l of plan.labels) {
    if (!isBuilding(city, l.node)) continue;
    const own = lotOf(city, l.node);
    // At a floor the words stand in front of the facade that faces south, so the stack stays readable.
    label(l.text, l.height === undefined ? roofAnchor(city, l.node) : [own.x + own.w / 2, l.height, own.z + own.d + 0.4]);
  }

  const empty = picture.ghosts.length + picture.boxes.length + picture.marks.length + picture.labels.length + (picture.arrows?.length ?? 0) === 0;
  return empty ? null : picture;
}

/**
 * The arrivals of `to` that an arrival of `from` becomes: the same building, in the order of the plans, at another
 * place. Pairs of indexes into `to.arrivals` and `from.arrivals`.
 */
function movedArrivals(from: PlanPreview, to: PlanPreview): [number, number][] {
  const pairs: [number, number][] = [];
  const used = new Set<number>();
  to.arrivals.forEach((a, k) => {
    const j = from.arrivals.findIndex((b, i) => !used.has(i) && b.node === a.node && b.w === a.w && b.d === a.d);
    if (j < 0) return;
    used.add(j);
    const b = from.arrivals[j]!;
    if (Math.abs(b.x - a.x) > SAME || Math.abs(b.z - a.z) > SAME) pairs.push([k, j]);
  });
  return pairs;
}

/** True when a ghost of `from` stands elsewhere in `to`: the place of a proposal settled (`glidePlan`). */
export function plansGlide(from: PlanPreview | null, to: PlanPreview | null): boolean {
  return !!from && !!to && movedArrivals(from, to).length > 0;
}

/**
 * The plan `to` with its ghosts on the way from where `from` has them: `k` from 0 (still there) to 1 (arrived). Only
 * the place of a ghost glides, with its frame and its words; everything else is that of `to` at once. For the one
 * time the server replaces a provisional lot of a proposal by the settled one.
 */
export function glidePlan(from: PlanPreview, to: PlanPreview, k: number): PlanPreview {
  const pairs = movedArrivals(from, to);
  if (pairs.length === 0 || k >= 1) return to;
  const t = Math.max(0, k);
  const arrivals = to.arrivals.slice();
  for (const [at, was] of pairs) {
    const a = to.arrivals[at]!;
    const b = from.arrivals[was]!;
    arrivals[at] = { ...a, x: b.x + (a.x - b.x) * t, z: b.z + (a.z - b.z) * t };
  }
  return { ...to, arrivals };
}

/** True when two plans show the same: the renderer then draws no frame. */
export function samePlan(a: PlanPreview | null, b: PlanPreview | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}
