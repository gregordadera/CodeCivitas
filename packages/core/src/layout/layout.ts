/**
 * Step 3 of the pipeline: from the derived model to the city package, with a city plan as memory.
 *
 * Rules:
 * - Containment is hard: every lot lies inside the lot of its parent, siblings never overlap.
 * - Cities and regions are ordered south to north by dependency rank; solution folders come first, because
 *   regions are containers and rank only orders what is inside one container.
 * - Districts and buildings are alphabetical on first layout.
 * - Six footprints, so a class that grows a little moves nothing.
 * - Every district has building land; a city has land for new districts.
 * - With a plan, lots are kept and only the difference is placed (see `plan.ts`). Where there is a choice how to make
 *   room, the cheapest by the lots that move and how far they move (`moveCost`).
 * - Landscape on the borders (`landscape.ts`): every child of the land and of a region gets a margin by how little
 *   it has to do with its neighbours; the margin and half the gap of its parent are its belt of forest or water.
 *   A region there keeps a dry shore beyond its water (`LAYOUT.shore`), so the ways between regions run on land.
 *   Where a way still runs along a river at the inner border of a region or the land, that side gets a wider shore
 *   (`LAYOUT.rim`) and the city is laid out once more; the plan keeps the side.
 *   Crossings for the main connections are laid last, on the finished lots. With a plan, every way of the plan that
 *   still holds stays point for point (`CityPlan.ways`); only the others are laid anew.
 * - Deterministic: the same model and the same plan give the same city, byte for byte. The row order of the
 *   model does not matter.
 *
 * The work runs bottom-up (sizes: fields, districts, cities, regions, land), then top-down (positions).
 * Positions are kept relative to the parent until the very end; that is also the form the plan stores.
 */

import { allocateCity, Flag, NodeKind, Roof, type CityPackage, type CitySource } from "../city.js";
import { deriveModel, type Derived } from "../derive.js";
import { ACCESS_LEVELS, MODEL_SCHEMA, ORIGINS, TYPE_KINDS, type Model, type Project } from "../model.js";
import { normalizeModel, ProjectFlag, TypeFlag } from "../normalize.js";
import { Crossing, CROSSING_STRIDE, CrossingFlag, Landscape } from "../landscape.js";
import { hashString } from "../text.js";
import { classifyBuilding, doorsFor, isUiProject, packTraits } from "../townscape.js";
import { hasZoning, zonedForm, ZONE_RINGS, type LayoutZoning, type RingForm } from "../zoning.js";
import type { AbroadInput } from "../abroad.js";
import { layAbroad, type AbroadWays } from "./abroad.js";
import {
  flowFlags,
  landscapeAreasOf,
  layCrossings,
  RimSide,
  rimsWanted,
  type Belt,
  type CrossingRequest,
  type PlannedCrossing,
} from "./landscape.js";
import {
  findFreeSpot,
  isFreeSpot,
  Occupancy,
  overlaps,
  packBlocks,
  packField,
  packRanks,
  YARD_AFTER_MAX,
  YARD_BEFORE_MAX,
  yardAfter,
  yardBefore,
  type Box,
  type RankItem,
  type Refit,
  type Size,
} from "./pack.js";
import { FOOTPRINTS, LAYOUT, LAYOUT_METRIC } from "./params.js";
import {
  crossingKey,
  indexPlan,
  planChildren,
  plannedWays,
  planNode,
  PLAN_SCHEMA,
  PlanWay,
  roadKey,
  writeWays,
  type CityPlan,
  type PlanIndex,
  type PlannedWays,
  type PlanWayEntry,
} from "./plan.js";
import { packAround, packRings, placeInField, placeSkylineInField, PlaceWant } from "./zoning-pack.js";

export interface LayoutOptions {
  /** Plan of an earlier layout of the same solution. Missing or unusable: lay out from scratch. */
  plan?: CityPlan | null;
  /** Count generated code towards building height. Default `false`. */
  generatedHeights?: boolean;
  /**
   * Back doors between projects (`InternalsVisibleTo`), by project ID: `from` may see the internals of `to`. Each
   * becomes a footbridge. `buildCity` reads them from `Project.friends`.
   */
  friends?: readonly { from: string; to: string }[];
  /**
   * The zoning of the solution (`zoning.ts`): forms chosen by the user or suggested by the agent, the place of
   * a building in its district, the ring of a district. Missing or empty: the city is what it is without it, byte
   * for byte.
   */
  zoning?: LayoutZoning | null;
  /**
   * Packages, projects outside the solution and unresolved references, by project ID (`abroadInput`). They become
   * the harbour, the neighbour countries and the border crossings (`city.abroad`). `buildCity` reads them from the
   * model; missing or `null`: nothing abroad.
   */
  abroad?: AbroadInput | null;
}

export interface LayoutReport {
  /** `false` if no plan was given or the plan could not be used. */
  planUsed: boolean;
  /** Nodes that kept their lot, relative to their parent. */
  kept: number;
  /** Nodes that were in the plan but changed place or size, relative to their parent. */
  moved: number;
  /** Nodes that were not in the plan. Without a plan these are all nodes. */
  placed: number;
  /** Districts whose buildings were laid out again because the district was full. */
  relaid: string[];
  /** Groups that were extended to make room. */
  extended: string[];
  /** Crossings for which no way between the two sides was found; they are left out of the package. */
  unrouted: number;
  /** Ways (crossings and roads abroad) that kept the way of the plan, point for point (`CityPlan.ways`). */
  waysKept: number;
  /**
   * Ways of the plan whose ends no longer lay on the edges of their sides, mended there (`repairWay`):
   * every other point stays. Counted neither in `waysKept` nor in `waysLaid`.
   */
  waysRepaired: number;
  /** Ways laid anew: new ones, and those of the plan that no longer held. Without ways in the plan, all of them. */
  waysLaid: number;
}

export interface LayoutResult {
  city: CityPackage;
  /** Plan of this city; pass it to the next layout of the same solution. */
  plan: CityPlan;
  report: LayoutReport;
}

const GROUND_COLOUR = "#9aa3ad";
const ROOF_BY_KIND: Record<(typeof TYPE_KINDS)[number], Roof> = {
  class: Roof.Flat,
  struct: Roof.Gable,
  interface: Roof.Truss,
  enum: Roof.Kiosk,
  record: Roof.Gable,
  recordStruct: Roof.Gable,
  delegate: Roof.Other,
};
const INTERFACE_KIND = TYPE_KINDS.indexOf("interface");
const PUBLIC_ACCESS = ACCESS_LEVELS.indexOf("public");
/** The city package lists at most this many main connections between cities. */
export const CITY_LINKS_MAX = 200;
/**
 * At most this many crossings beyond the main connections, so that every two sides that depend on each other have one
 * as soon as one side is a region.
 */
export const MINOR_CROSSINGS_MAX = 200;

interface Item extends Box {
  /** Lot in the plan, relative to the same parent, or `null`. */
  plan: Box | null;
  /** Hierarchy group, or -1 for the building field of the district itself. */
  group: number;
  /** Number of buildings inside; decides who gives way when two lots collide. */
  weight: number;
  done: boolean;
  /** Had to give way to a growing neighbour and looks for a new lot. */
  evicted: boolean;
  /**
   * Metres the lot grew to the north while its content kept its place (`north`): `plan` starts as much further north
   * and is as much deeper.
   */
  north: number;
}

function padOf(kind: number): number {
  return kind === NodeKind.Land ? LAYOUT.landPad : kind === NodeKind.Region ? LAYOUT.regionPad : kind === NodeKind.City ? LAYOUT.cityPad : LAYOUT.districtPad;
}

/** Width of the streets between the children of a group of this kind. */
function gapOf(kind: number): number {
  return kind === NodeKind.Land ? LAYOUT.landGap : kind === NodeKind.Region ? LAYOUT.regionGap : kind === NodeKind.City ? LAYOUT.cityGap : LAYOUT.districtGap;
}

/** Key of a lot (x, z) a search remembers: both whole metres, 0 or more and far below 2^25, so x * LOT_KEY + z is one. */
const LOT_KEY = 1 << 25;

function isWhole(...values: number[]): boolean {
  return values.every((v) => Number.isInteger(v) && v >= 0 && v < 1e7);
}

/**
 * Side of the plaza in the middle of a district of n buildings of which `towers` are tall (`LAYOUT.towerHeight`), or 0
 * when the district is no quarter of tall buildings (`LAYOUT.plazaTowers`, `plazaShare`).
 */
export function plazaSide(n: number, towers: number): number {
  if (towers < LAYOUT.plazaTowers || towers < n * LAYOUT.plazaShare) return 0;
  let k = 0;
  while (k < LAYOUT.plazaSteps.length && n >= LAYOUT.plazaSteps[k]!) k++;
  return LAYOUT.plazaSides[k]!;
}

/** Lays out the city for a derived model. */
export function layoutCity(derived: Derived, options: LayoutOptions = {}): LayoutResult {
  return layout(derived, options, "full");
}

export interface SiteInput {
  source: CitySource;
  /** The projects as read from the solution file. `analyzed` may be left out before the analysis ran. */
  projects: readonly (Pick<Project, "id" | "name" | "folder" | "isTest"> & Partial<Pick<Project, "path" | "analyzed">>)[];
}

/**
 * The `site` stage: staked-out land for every project, before the model is there.
 * Without a plan every city is a plot of the same size, ordered alphabetically. With the plan of an earlier
 * full layout, regions and cities appear at exactly their known place and size.
 */
export function layoutSite(input: SiteInput, options: Pick<LayoutOptions, "plan"> = {}): CityPackage {
  const model: Model = {
    schema: MODEL_SCHEMA,
    source: { provider: input.source.provider, solution: input.source.solution, ...(input.source.revision !== undefined ? { revision: input.source.revision } : {}) },
    projects: input.projects.map((p) => ({ id: p.id, name: p.name, path: p.path ?? "", folder: p.folder, isTest: p.isTest, analyzed: p.analyzed ?? true })),
    types: [],
    edges: [],
  };
  return layout(deriveModel(normalizeModel(model)), options, "site").city;
}

/**
 * At most this many buildings of a field give way to a new one that fits nowhere (`reconcileField`), and only if that
 * moves fewer lots than the strip it would otherwise get.
 */
const MAKE_ROOM_MAX = 6;
/** In a field of more buildings, the lots tried for it lie along the lines of the this many nearest its centre. */
const MAKE_ROOM_NEAR = 48;

/**
 * Metres a lot may move for the cost of one more lot that moves. Where the layout chooses with a plan
 * how to make room (free land, a strip, a push, buildings that make room, growth to the east or north), a lot that moves
 * d metres costs 1 + d / MOVE_METRES (`moveCost`), so three buildings that move a few metres are cheaper than a region
 * that jumps hundreds of metres, even if the region holds fewer lots: a city stays where its user knows it. Measured
 * against 100 and 200 on 1,536 hard changes: 150 ends every jump over 100 m that 100 ends, and moves fewer lots.
 */
const MOVE_METRES = 150;

/** The cost of `lots` lots that move `metres` each (`MOVE_METRES`). */
const moveCost = (lots: number, metres: number): number => lots * (1 + metres / MOVE_METRES);

/** Where a strip in the south of a group of content width `width` starts for a lot of width `w` at `x`: below it. */
const stripAt = (x: number, w: number, width: number): number => Math.max(0, Math.min(x, width - w));

/** At most this many layouts more, each with the sides of the rims its ways asked for (`rimsWanted`). */
const RIM_ROUNDS = 3;

/**
 * The layout with its rims (`LAYOUT.rim`): the sides the plan knows, then, as long as the ways of a full layout run along
 * a river at a side without one, once more with that side added. Rims are only added, never taken away, so the rounds
 * end; and a layout with its own plan finds all its sides in the plan and needs no second round.
 */
function layout(derived: Derived, options: LayoutOptions, stage: CityPackage["stage"]): LayoutResult {
  const h = derived.hierarchy;
  const index = indexPlan(options.plan);
  const planRim = new Uint8Array(h.count);
  if (index) {
    for (let g = 0; g < h.count; g++) {
      if (h.kind[g] !== NodeKind.Land && h.kind[g] !== NodeKind.Region) continue;
      const node = planNode(index, h.id[g]!, g === 0 ? null : h.id[h.parent[g]!]!);
      if (node >= 0) planRim[g] = index.rimAt.get(node) ?? 0;
    }
  }
  const rim = planRim.slice();
  const planned = index && stage === "full" ? plannedWays(index) : null;
  let pass = layoutPass(derived, options, stage, index, planRim, rim, planned);
  for (let round = 0; stage === "full" && round < RIM_ROUNDS; round++) {
    let grew = false;
    for (const [node, sides] of rimsWanted(pass.result.city)) {
      const g = pass.groupOfNode.get(node);
      if (g === undefined || (rim[g]! | sides) === rim[g]) continue;
      rim[g]! |= sides;
      grew = true;
    }
    if (!grew) break;
    pass = layoutPass(derived, options, stage, index, planRim, rim, planned);
  }
  return pass.result;
}

function layoutPass(
  derived: Derived,
  options: LayoutOptions,
  stage: CityPackage["stage"],
  index: PlanIndex | null,
  planRim: Uint8Array,
  rim: Uint8Array,
  planned: PlannedWays | null,
): { result: LayoutResult; groupOfNode: Map<number, number> } {
  const { model, hierarchy: h } = derived;
  const { types, projects, strings } = model;
  const groupCount = h.count;
  const tc = types.count;
  /**
   * Distance from the border of group g to its content on one side: the pad of its kind, and the rim where it has one
   * (`rims`: those of this layout, or `planRim`: those the plan was made with, to read the planned lots).
   */
  const padAt = (g: number, side: number, rims: Uint8Array = rim): number => padOf(h.kind[g]!) + (rims[g]! & side ? LAYOUT.rim : 0);
  const zoning = hasZoning(options.zoning) ? options.zoning : null;
  const zonedTypes = zoning?.types && zoning.types.size > 0 ? zoning.types : null;
  const zonedDistricts = zoning?.districts && zoning.districts.size > 0 ? zoning.districts : null;
  const ringForm: RingForm = zoning?.ringForm ?? "around";
  const report: LayoutReport = { planUsed: index !== null, kept: 0, moved: 0, placed: 0, relaid: [], extended: [], unrouted: 0, waysKept: 0, waysRepaired: 0, waysLaid: 0 };
  const typeId = (t: number): string => strings[types.id[t]!]!;

  // Lots relative to the content area of the parent (groups) or to the building field (buildings).
  const gx = new Int32Array(groupCount);
  const gz = new Int32Array(groupCount);
  const gw = new Int32Array(groupCount);
  const gd = new Int32Array(groupCount);
  const fx = new Int32Array(groupCount);
  const fz = new Int32Array(groupCount);
  const fw = new Int32Array(groupCount);
  const fd = new Int32Array(groupCount);
  const bx = new Int32Array(tc);
  const bz = new Int32Array(tc);
  const footprint = new Int32Array(tc);
  for (let t = 0; t < tc; t++) footprint[t] = FOOTPRINTS[derived.sizeClass[t]!]!;

  // Rank of a group: the mean rank of its cities. A group of only test projects belongs to the test zone.
  const rankSum = new Float64Array(groupCount);
  const cityCount = new Int32Array(groupCount);
  const testCount = new Int32Array(groupCount);
  /** Brownfields per district: x, z, side relative to its building field (see `reconcileField`). */
  const vacant: (number[] | undefined)[] = new Array<number[] | undefined>(groupCount);
  /** The square kept free in the middle of a district (`LAYOUT.plazaSides`), relative to its building field. */
  const plazaOf: (Box | undefined)[] = new Array<Box | undefined>(groupCount);

  const planBox = (source: readonly number[], offset: number): Box | null => {
    const x = source[offset]!;
    const z = source[offset + 1]!;
    const w = source[offset + 2]!;
    const d = source[offset + 3]!;
    return isWhole(x, z, w, d) ? { x, z, w, d } : null;
  };
  const planOf = (g: number): number => (index ? planNode(index, h.id[g]!, g === 0 ? null : h.id[h.parent[g]!]!) : -1);

  // Margins: landscape around a child of the land or of a region beyond half the gap of its parent. The child is
  // packed with its margin, so the lot itself stays what it was and the margin lies between the neighbours. A region
  // there is packed with its dry shore beyond that (`LAYOUT.shore`); its belt does not reach the shore.
  const shore = new Int32Array(groupCount);
  for (let g = 1; g < groupCount; g++) if (h.kind[g] === NodeKind.Region && hasBelt(h, g)) shore[g] = LAYOUT.shore;
  const { margin, belted } = marginsOf(derived, stage, (g) => {
    const node = planOf(g);
    if (node < 0) return -1;
    const m = index!.marginAt.get(node) ?? 0;
    // A margin that does not fit around the stored lot (a plan edited by hand) is worked out again.
    const lot = planBox(index!.plan.rects, node * 4);
    return lot && lot.x >= m + shore[g]! && lot.z >= m + shore[g]! ? m : -1;
  });
  /** Room around a lot when it is packed: margin and shore. */
  const room = (g: number): number => margin[g]! + shore[g]!;
  /** The lot in the plan with its room around it, relative to the content area of the parent. */
  const plannedItem = (node: number, m: number): Box | null => {
    const box = planBox(index!.plan.rects, node * 4);
    return box && m > 0 ? { x: box.x - m, z: box.z - m, w: box.w + 2 * m, d: box.d + 2 * m } : box;
  };
  /**
   * Metres group g, or the building field of district g (`northField`), grew to the north in this layout: its content
   * moved as much further from its northern border and so kept its place. Set by `reconcile` and `reconcileField`.
   */
  const north = new Int32Array(groupCount);
  const northField = new Int32Array(groupCount);
  /** The planned box `plan` of a lot that grew `n` metres to the north. */
  const grownNorth = (plan: Box | null, n: number): Box | null => (plan && n > 0 ? { x: plan.x, z: plan.z - n, w: plan.w, d: plan.d + n } : plan);
  const itemOf = (g: number): Item => {
    const node = planOf(g);
    const m = room(g);
    const plan = grownNorth(node >= 0 ? plannedItem(node, m) : null, north[g]!);
    return { x: 0, z: 0, w: gw[g]! + 2 * m, d: gd[g]! + 2 * m, plan, group: g, weight: h.typeEnd[g]! - h.typeStart[g]!, done: false, evicted: false, north: plan ? north[g]! : 0 };
  };

  // Free land south of every group according to the plan: how far the group can grow south without touching
  // anything. Land beyond the border of the parent counts as far as the parent itself has room.
  const roomSouth = new Float64Array(groupCount);
  if (index) {
    const { rects, fields } = index.plan;
    roomSouth[0] = Infinity;
    for (let g = 1; g < groupCount; g++) {
      const parent = h.parent[g]!;
      const node = planOf(g);
      const parentNode = planOf(parent);
      const mine = node >= 0 ? plannedItem(node, room(g)) : null;
      const lot = parentNode >= 0 ? planBox(rects, parentNode * 4) : null;
      if (!mine || !lot) continue;
      const tight = Math.ceil(gapOf(h.kind[parent]!) / 2);
      const south = mine.z + mine.d;
      let limit = Infinity;
      const consider = (other: Box | null): void => {
        if (other && other.z >= south && other.x < mine.x + mine.w + tight && mine.x < other.x + other.w + tight) limit = Math.min(limit, other.z - tight);
      };
      for (const c of h.children[parent]!) {
        const sibling = c === g ? -1 : planOf(c);
        if (sibling >= 0) consider(plannedItem(sibling, room(c)));
      }
      const field = h.types[parent]!.length > 0 ? index.fieldAt.get(parentNode) : undefined;
      if (field !== undefined) consider(planBox(fields, field));
      roomSouth[g] = limit < Infinity ? Math.max(0, limit - south) : Math.max(0, lot.d - padAt(parent, RimSide.North, planRim) - padAt(parent, RimSide.South, planRim) - south) + roomSouth[parent]!;
    }
  }

  /** Lots inside group g, itself included: what moves when it moves. */
  const nodesIn = (g: number): number => h.typeEnd[g]! - h.typeStart[g]! + h.subtreeEnd[g]! - g;
  /** Depth of the content area of group g as planned, or -1. */
  const plannedDepth = (g: number): number => {
    const node = planOf(g);
    const lot = node >= 0 ? planBox(index!.plan.rects, node * 4) : null;
    return lot ? lot.d - padAt(g, RimSide.North, planRim) - padAt(g, RimSide.South, planRim) : -1;
  };
  /**
   * Free land east of the building field `field` (as planned) of district g, inside its planned content area and clear
   * of its other children by half a street: how much wider the field can grow without touching anything.
   */
  const roomEast = (g: number, field: Box): number => {
    const node = planOf(g);
    const lot = node >= 0 ? planBox(index!.plan.rects, node * 4) : null;
    if (!lot) return 0;
    const tight = Math.ceil(gapOf(h.kind[g]!) / 2);
    const right = field.x + field.w;
    let limit = lot.w - padAt(g, RimSide.West, planRim) - padAt(g, RimSide.East, planRim) - right;
    for (const c of h.children[g]!) {
      const at = planOf(c);
      const o = at >= 0 ? plannedItem(at, room(c)) : null;
      if (o && o.x >= right && o.z < field.z + field.d + tight && field.z < o.z + o.d + tight) limit = Math.min(limit, o.x - tight - right);
    }
    return Math.max(0, limit);
  };
  /**
   * The cost of the lots that move, by the plan, when `mine` (the planned lot of child `self` of group p, or of its building field
   * for -1) grows `grow` metres to the south, as `reconcile` carries it: the siblings in its way and everything in them
   * move south, and where the content of p grows past its planned depth, p grows (one lot) and the same follows for p
   * among its own siblings. An estimate for choosing between strips and making room (`reconcileField`). Where the
   * grown child is no heavier than what it pushes and finds free land in p as planned, `reconcile` may move it there
   * instead (the lighter side): then its own lots move and nothing above (before, the push was
   * counted). Free land south (the land for new districts of a city, a gap) takes the growth without a move. Every lot
   * that moves counts by how far it moves too (`moveCost`), and the cheapest way is taken, as
   * `reconcile` takes it.
   */
  const growthCost = (p: number, self: number, mine: Box, grow: number): number => {
    const gap = gapOf(h.kind[p]!);
    const tight = Math.ceil(gap / 2);
    const others: { box: Box; nodes: number; weight: number }[] = [];
    for (const c of h.children[p]!) {
      if (c === self) continue;
      const node = planOf(c);
      const box = node >= 0 ? plannedItem(node, room(c)) : null;
      if (box) others.push({ box, nodes: nodesIn(c), weight: h.typeEnd[c]! - h.typeStart[c]! });
    }
    if (self >= 0 && h.types[p]!.length > 0) {
      const at = index!.fieldAt.get(planOf(p));
      const box = at !== undefined ? planBox(index!.plan.fields, at) : null;
      if (box) others.push({ box, nodes: h.types[p]!.length, weight: h.types[p]!.length });
    }
    const d = mine.d + grow;
    const pushed = new Set<{ box: Box; nodes: number; weight: number }>();
    let shift = 0;
    for (const o of others) {
      if (!overlaps(o.box, mine.x, mine.z, mine.w, d, tight)) continue;
      pushed.add(o);
      shift = Math.max(shift, mine.z + d + gap - o.box.z);
    }
    for (let grew = pushed.size > 0; grew; ) {
      grew = false;
      for (const o of others) {
        if (pushed.has(o)) continue;
        for (const m of pushed) {
          if (!overlaps(o.box, m.box.x, m.box.z + shift, m.box.w, m.box.d, tight)) continue;
          pushed.add(o);
          grew = true;
          break;
        }
      }
    }
    let nodes = 0;
    let weight = 0;
    let bottom = mine.z + d;
    for (const m of pushed) {
      nodes += m.nodes;
      weight += m.weight;
      bottom = Math.max(bottom, m.box.z + shift + m.box.d);
    }
    const depth = plannedDepth(p);
    const own = p > 0 && depth >= 0 ? plannedItem(planOf(p), room(p)) : null;
    /** Lots that move up the line when the content of p reaches down to `low`. */
    const up = (low: number): number => (p === 0 || depth < 0 || low <= depth ? 0 : own ? 1 + growthCost(h.parent[p]!, p, own, low - depth) : 1);
    const push = moveCost(nodes, shift) + up(bottom);
    if (pushed.size === 0) return push;
    // As `reconcile` decides: the cheapest of free land in p (for the lighter side), a strip in the south of p (for the
    // lighter side where p has room there, else inside the land) and the push, each by the lots it moves and how far.
    const mineNodes = self >= 0 ? nodesIn(self) : h.types[p]!.length;
    const lighter = (self >= 0 ? h.typeEnd[self]! - h.typeStart[self]! : h.types[p]!.length) <= weight;
    let best = push;
    if (depth >= 0 && ((lighter && gap + d <= roomSouth[p]!) || p > 0)) {
      const width = plannedWidth(p);
      const x = width >= 0 ? stripAt(mine.x, mine.w, width) : 0;
      best = Math.min(best, moveCost(mineNodes, Math.hypot(mine.x - x, depth + gap - mine.z)) + up(depth + gap + d));
    }
    if (lighter) {
      const width = plannedWidth(p);
      const boxes = others.map((o) => o.box);
      const spot = width >= 0 && depth >= 0 ? findFreeSpot(boxes, width, depth, mine.w, d, gap, { x: mine.x + mine.w / 2, z: mine.z + mine.d / 2 }) : null;
      if (spot) best = Math.min(best, moveCost(mineNodes, Math.hypot(spot.x - mine.x, spot.z - mine.z)));
    }
    return best;
  };
  /**
   * The same as `growthCost` for growth to the north, as `reconcile` carries it: `mine` grows `grow` metres to the north
   * and keeps its content where it is; the siblings in its way and everything in them move north, and where the content
   * of p reaches past its northern border, p grows to the north (one lot) and the same follows among its own siblings.
   * `Infinity` where the land itself would have to grow north (everything would move).
   */
  const northCost = (p: number, self: number, mine: Box, grow: number): number => {
    const gap = gapOf(h.kind[p]!);
    const tight = Math.ceil(gap / 2);
    const others: { box: Box; nodes: number }[] = [];
    for (const c of h.children[p]!) {
      if (c === self) continue;
      const node = planOf(c);
      const box = node >= 0 ? plannedItem(node, room(c)) : null;
      if (box) others.push({ box, nodes: nodesIn(c) });
    }
    if (self >= 0 && h.types[p]!.length > 0) {
      const at = index!.fieldAt.get(planOf(p));
      const box = at !== undefined ? planBox(index!.plan.fields, at) : null;
      if (box) others.push({ box, nodes: h.types[p]!.length });
    }
    const z = mine.z - grow;
    const pushed = new Set<{ box: Box; nodes: number }>();
    let shift = 0;
    for (const o of others) {
      if (!overlaps(o.box, mine.x, z, mine.w, mine.d + grow, tight)) continue;
      pushed.add(o);
      shift = Math.max(shift, o.box.z + o.box.d + gap - z);
    }
    for (let grew = pushed.size > 0; grew; ) {
      grew = false;
      for (const o of others) {
        if (pushed.has(o)) continue;
        for (const m of pushed) {
          if (!overlaps(o.box, m.box.x, m.box.z - shift, m.box.w, m.box.d, tight)) continue;
          pushed.add(o);
          grew = true;
          break;
        }
      }
    }
    let cost = 0;
    let top = z;
    for (const m of pushed) {
      cost += moveCost(m.nodes, shift);
      top = Math.min(top, m.box.z - shift);
    }
    if (top >= 0) return cost;
    if (p === 0) return Infinity;
    const own = plannedItem(planOf(p), room(p));
    return own ? cost + 1 + northCost(h.parent[p]!, p, own, -top) : Infinity;
  };
  /** Width of the content area of group g as planned, or -1. */
  const plannedWidth = (g: number): number => {
    const node = planOf(g);
    const lot = node >= 0 ? planBox(index!.plan.rects, node * 4) : null;
    return lot ? lot.w - padAt(g, RimSide.West, planRim) - padAt(g, RimSide.East, planRim) : -1;
  };
  /**
   * The cost of the lots that move, by the plan, when `mine` (as for `growthCost`) grows `grow` metres to the east, as `reconcile`
   * carries it, or `Infinity` where that is not clear: a grown child stays at its corner and its parent widens with it
   * (one lot each) where the content grows past its planned width. With the `weight` of the grown child (its
   * buildings), the lighter siblings in its way give way and take the free land nearest their lots (`findFreeSpot`, as
   * `reconcile` does): all their lots move. So at every level up the line, a parent that widens with the weight of all
   * its buildings (before, only on the first level). Without a weight, or where they are not lighter
   * or find no free land, anything in the way is `Infinity` (`reconcile` does not push siblings east). A lot that gives
   * way counts by how far it goes (`moveCost`), as in `growthCost` and `northCost`.
   */
  const eastCost = (p: number, self: number, mine: Box, grow: number, weight = -1): number => {
    const gap = gapOf(h.kind[p]!);
    const tight = Math.ceil(gap / 2);
    const w = mine.w + grow;
    const others: Box[] = [];
    const away: { box: Box; nodes: number }[] = [];
    let blocking = 0;
    for (const c of h.children[p]!) {
      if (c === self) continue;
      const node = planOf(c);
      const box = node >= 0 ? plannedItem(node, room(c)) : null;
      if (!box) continue;
      if (!overlaps(box, mine.x, mine.z, w, mine.d, tight)) others.push(box);
      else if (weight < 0) return Infinity;
      else {
        away.push({ box, nodes: nodesIn(c) });
        blocking += h.typeEnd[c]! - h.typeStart[c]!;
      }
    }
    if (self >= 0 && h.types[p]!.length > 0) {
      const at = index!.fieldAt.get(planOf(p));
      const box = at !== undefined ? planBox(index!.plan.fields, at) : null;
      if (box && overlaps(box, mine.x, mine.z, w, mine.d, tight)) return Infinity;
      if (box) others.push(box);
    }
    if (away.length > 0 && blocking >= weight) return Infinity;
    const width = plannedWidth(p);
    let cost = 0;
    if (away.length > 0) {
      const depth = plannedDepth(p);
      if (width < 0 || depth < 0) return Infinity;
      const placed = [...others, { x: mine.x, z: mine.z, w, d: mine.d }];
      for (const { box, nodes } of away) {
        const spot = findFreeSpot(placed, Math.max(width, mine.x + w), depth, box.w, box.d, gap, { x: box.x + box.w / 2, z: box.z + box.d / 2 });
        if (!spot) return Infinity;
        placed.push({ ...spot, w: box.w, d: box.d });
        cost += moveCost(nodes, Math.hypot(spot.x - box.x, spot.z - box.z));
      }
    }
    if (p === 0 || width < 0 || mine.x + w <= width) return cost;
    const own = plannedItem(planOf(p), room(p));
    return own ? cost + 1 + eastCost(h.parent[p]!, p, own, mine.x + w - width, h.typeEnd[p]! - h.typeStart[p]!) : Infinity;
  };

  // --- placing the children of a group ---------------------------------------------------------------

  /**
   * Carries the children of a group forward from the plan:
   * - A child with an unchanged lot stays.
   * - A child that changed size stays at its corner. If that pushes it over the border of the group, the
   *   group grows with it. If it grew to the south into its neighbours, they move south by the same amount.
   *   If it collides with neighbours in another way, the lighter side (fewer buildings) gives way.
   * - A child that grew to the north (`Item.north`: its content kept its place) keeps its southern border. Its
   *   neighbours in the way move north by the same amount, and where that reaches past the northern border, the
   *   group grows north too (`north` in the result; never the land), so that everything in it keeps its place.
   * - A new child, or one that gave way, takes free land next to its alphabetical neighbour or its old lot.
   *   Without free land the group is extended, districts to the south (where a city keeps its building
   *   land), other groups to the cheaper side.
   * Streets may narrow to half their width when something grows; new lots always keep the full street.
   * Returns `null` if the plan knows none of the children; the group is then laid out from scratch.
   */
  const reconcile = (g: number, items: Item[], planned: Size, gap: number): (Size & { north: number }) | null => {
    const tight = Math.ceil(gap / 2);
    let width = planned.w;
    let depth = planned.d;
    const placed: Item[] = [];
    /**
     * The group grows `k` metres to the north: everything in it moves as much further from its northern border, so it
     * keeps its place, and so does every planned lot not yet placed. Never the land: its border is where the world
     * begins, so everything would move.
     */
    let grown = 0;
    const growNorth = (k: number): void => {
      for (const item of items) {
        if (item.done) item.z += k;
        if (item.plan) item.plan.z += k;
      }
      depth += k;
      grown += k;
    };
    for (const item of items) {
      const p = item.plan;
      // A lot grown north is placed after all that stay, like one grown south, so it never takes their land.
      if (p && p.w === item.w && p.d === item.d && item.north === 0 && isFreeSpot(placed, width, depth, p.x, p.z, p.w, p.d, tight)) {
        item.x = p.x;
        item.z = p.z;
        item.done = true;
        placed.push(item);
      }
    }
    if (!items.some((item) => item.plan !== null)) return null;
    let extended = false;
    const queue = items.filter((item) => !item.done);
    for (let q = 0; q < queue.length; q++) {
      const item = queue[q]!;
      const p = item.plan;
      let spot: { x: number; z: number } | null = null;
      if (p && !item.evicted) {
        // Grown north past the border of the group: the group grows north with it (not the land).
        if (item.north > 0 && p.z < 0 && g > 0) growNorth(-p.z);
        const blockers = placed.filter((other) => overlaps(other, p.x, p.z, item.w, item.d, tight));
        let stays = blockers.length === 0;
        if (!stays && item.north > 0 && blockers.every((other) => other.z + other.d <= p.z + item.north)) {
          // Grown to the north into its neighbours: everything in its way moves north by the same amount, the mirror
          // of the push to the south below, and the group grows north where that reaches past its border. Chosen
          // where that moves fewer lots than growth to the south (`northCost`).
          let shift = 0;
          for (const other of blockers) shift = Math.max(shift, other.z + other.d + gap - p.z);
          const pushed = new Set(blockers);
          for (let grew = true; grew; ) {
            grew = false;
            for (const other of placed) {
              if (pushed.has(other)) continue;
              for (const member of pushed) {
                if (!overlaps(other, member.x, member.z - shift, member.w, member.d, tight)) continue;
                pushed.add(other);
                grew = true;
                break;
              }
            }
          }
          let top = 0;
          for (const member of pushed) top = Math.min(top, member.z - shift);
          if (top >= 0 || g > 0) {
            for (const member of pushed) member.z -= shift;
            if (top < 0) growNorth(-top);
            stays = true;
          }
        } else if (!stays && blockers.every((other) => other.z >= p.z + p.d)) {
          // Grown to the south: everything in its way moves south by the same amount, like lines below an
          // inserted line. The group grows only by that amount, which the building land further up can
          // usually take. If the grown child is the lighter side and there is free land for it, inside the
          // group or south of it, it moves there instead; so it does where that moves fewer lots than the push.
          let shift = 0;
          for (const other of blockers) shift = Math.max(shift, p.z + item.d + gap - other.z);
          const pushed = new Set(blockers);
          for (let grew = true; grew; ) {
            grew = false;
            for (const other of placed) {
              if (pushed.has(other)) continue;
              for (const member of pushed) {
                if (!overlaps(other, member.x, member.z + shift, member.w, member.d, tight)) continue;
                pushed.add(other);
                grew = true;
                break;
              }
            }
          }
          // Lots of the plan not placed yet (they changed size too) that lie in the way below: they move with the push
          // (before, only the placed ones did, and a waiting one then found its lot taken and was
          // moved to a strip of its own).
          const waiting = new Set<Item>();
          const below = (o: Item, x: number, z: number, w: number, d: number): boolean => overlaps({ x: o.plan!.x, z: o.plan!.z, w: o.w, d: o.d }, x, z, w, d, tight);
          for (let grew = true; grew; ) {
            grew = false;
            for (let k = q + 1; k < queue.length; k++) {
              const o = queue[k]!;
              if (o.done || !o.plan || o.evicted || o === item || waiting.has(o) || o.plan.z < p.z + p.d) continue;
              let hit = below(o, p.x, p.z, item.w, item.d);
              for (const member of pushed) if (!hit && below(o, member.x, member.z + shift, member.w, member.d)) hit = true;
              for (const member of waiting) if (!hit && below(o, member.plan!.x, member.plan!.z + shift, member.w, member.d)) hit = true;
              if (!hit) continue;
              waiting.add(o);
              grew = true;
            }
          }
          let pushedWeight = 0;
          for (const member of pushed) pushedWeight += member.weight;
          for (const member of waiting) pushedWeight += member.weight;
          // The cheapest of: the grown child moves to free land in the group (if it is the lighter side), to a strip
          // in the south of the group (the lighter side where the group has room there, else where the group may grow,
          // not the land), or its neighbours are pushed. Each by the lots it moves and how far (`moveCost`), and what
          // the growth of the group moves further up, by the plan (`growthCost`). Ties: free land, strip, push; between
          // strip and push the strip only for the lighter side (before, the lighter side always moved
          // where it found land, however far, and the heavier one by the number of lots alone).
          const lighter = item.weight <= pushedWeight;
          const own = g > 0 && planOf(g) >= 0 ? plannedItem(planOf(g), room(g)) : null;
          const planned = g > 0 ? plannedDepth(g) : -1;
          const upLine = own !== null && planned >= 0;
          const up = (bottom: number): number => (upLine && bottom > planned ? 1 + growthCost(h.parent[g]!, g, own!, bottom - planned) : 0);
          const nodesOf = (it: Item): number => (it.group >= 0 ? nodesIn(it.group) : h.types[g]!.length);
          let pushedNodes = 0;
          let bottom = depth;
          for (const member of pushed) {
            pushedNodes += nodesOf(member);
            bottom = Math.max(bottom, member.z + shift + member.d);
          }
          for (const member of waiting) {
            pushedNodes += nodesOf(member);
            bottom = Math.max(bottom, member.plan!.z + shift + member.d);
          }
          const free = lighter ? findFreeSpot(placed, width, depth, item.w, item.d, gap, { x: p.x + p.w / 2, z: p.z + p.d / 2 }) : null;
          const freeCost = free ? moveCost(nodesOf(item), Math.hypot(free.x - p.x, free.z - p.z)) : Infinity;
          const stripFits = (lighter && gap + item.d <= roomSouth[g]!) || upLine;
          // The strip lies straight south of the lot where the group is wide enough (before, at its
          // western border): the child moves down its own column, not across the group.
          const stripX = stripAt(p.x, item.w, width);
          const stripCost = stripFits ? moveCost(nodesOf(item), Math.hypot(p.x - stripX, depth + gap - p.z)) + up(depth + gap + item.d) : Infinity;
          const pushCost = moveCost(pushedNodes, shift) + up(bottom);
          if (free && freeCost <= stripCost && freeCost <= pushCost) spot = free;
          else if (stripFits && (stripCost < pushCost || (lighter && stripCost === pushCost))) {
            spot = { x: stripX, z: depth + gap };
            width = Math.max(width, stripX + item.w);
            depth += gap + item.d;
            extended = true;
          }
          if (!spot) {
            for (const member of pushed) {
              member.z += shift;
              if (member.z + member.d > depth) {
                depth = member.z + member.d;
                extended = true;
              }
            }
            for (const member of waiting) {
              member.plan!.z += shift;
              if (member.plan!.z + member.d > depth) {
                depth = member.plan!.z + member.d;
                extended = true;
              }
            }
            stays = true;
          }
        } else if (!stays) {
          let blocking = 0;
          for (const other of blockers) blocking += other.weight;
          if (blocking < item.weight) {
            for (const other of blockers) {
              placed.splice(placed.indexOf(other), 1);
              other.done = false;
              other.evicted = true;
              queue.push(other);
            }
            stays = true;
          }
        }
        if (stays && (p.z >= 0 || item.north === 0)) {
          spot = p;
          if (p.x + item.w > width || p.z + item.d > depth) {
            width = Math.max(width, p.x + item.w);
            depth = Math.max(depth, p.z + item.d);
            extended = true;
          }
        }
      }
      if (!spot) {
        let near: { x: number; z: number } | null = null;
        if (p) near = { x: p.x + p.w / 2, z: p.z + p.d / 2 };
        else {
          const i = items.indexOf(item);
          let j = i - 1;
          while (j >= 0 && !items[j]!.done) j--;
          if (j < 0) for (j = i + 1; j < items.length && !items[j]!.done; j++);
          const neighbour = items[j];
          if (neighbour) near = { x: neighbour.x + neighbour.w / 2, z: neighbour.z + neighbour.d / 2 };
        }
        spot = findFreeSpot(placed, width, depth, item.w, item.d, gap, near);
      }
      if (!spot) {
        const east = { w: width + gap + item.w, d: Math.max(depth, item.d) };
        const south = { w: Math.max(width, item.w), d: depth + gap + item.d };
        if (h.kind[g] !== NodeKind.District && east.w * east.d < south.w * south.d) {
          spot = { x: width + gap, z: 0 };
          width = east.w;
          depth = east.d;
        } else {
          // A lot of the plan straight south of where it was, a new one at the western border.
          spot = { x: p ? stripAt(p.x, item.w, width) : 0, z: depth + gap };
          width = Math.max(south.w, spot.x + item.w);
          depth = south.d;
        }
        extended = true;
      }
      item.x = spot.x;
      item.z = spot.z;
      item.done = true;
      placed.push(item);
    }
    if (extended || grown > 0) report.extended.push(h.id[g]!);
    return { w: width, d: depth, north: grown };
  };

  /**
   * The content area of a district or a city carried forward from the plan (`size`), fitted to its children where one
   * of them came out smaller than planned: a child that was laid out again (its rings changed, or it was full) and
   * packs tighter now. The group keeps its north-western corner and its children keep their lots; only the free land
   * east and south of them goes, down to what a fresh layout leaves (a city keeps its building land in the south,
   * `cityReserve`). Its siblings do not move: a smaller lot stays at its corner, and the parent keeps its own size
   * unless it is a district or city whose child came out smaller in turn. A group none of whose children came out
   * smaller keeps its size, whatever it holds: free land a group already has is never taken away by itself, so a
   * plan stays as it is until something is laid out again.
   */
  const fitted = (g: number, items: readonly Item[], size: Size): Size => {
    const kind = h.kind[g]!;
    if (kind !== NodeKind.District && kind !== NodeKind.City) return size;
    if (!items.some((item) => item.plan && (item.w < item.plan.w || item.d < item.plan.d))) return size;
    let w = 0;
    let d = 0;
    for (const item of items) {
      w = Math.max(w, item.x + item.w);
      d = Math.max(d, item.z + item.d);
    }
    if (kind === NodeKind.City) d += Math.max(LAYOUT.cityReserveMin, Math.ceil(d * LAYOUT.cityReserve));
    return { w: Math.min(size.w, w), d: Math.min(size.d, d) };
  };

  /** Size of the content area of group g after placing `items`; writes the positions back. */
  const arrange = (g: number, node: number, items: Item[], gap: number, fresh: () => Size, keeps?: () => boolean): Size => {
    let size: Size | null = null;
    let grown = 0;
    if (node >= 0) {
      // The content area as planned: the lot without the pads the plan was made with.
      const padX = padAt(g, RimSide.West, planRim) + padAt(g, RimSide.East, planRim);
      const padZ = padAt(g, RimSide.North, planRim) + padAt(g, RimSide.South, planRim);
      const lot = planBox(index!.plan.rects, node * 4);
      const carried = lot && lot.w >= padX && lot.d >= padZ ? reconcile(g, items, { w: lot.w - padX, d: lot.d - padZ }, gap) : null;
      if (carried) {
        size = { w: carried.w, d: carried.d };
        grown = carried.north;
      }
    }
    // Zoning: lots kept from the plan that no longer follow the rings of the districts are laid out again.
    if (size && keeps && !keeps()) size = null;
    if (size) size = fitted(g, items, size);
    north[g] = size ? grown : 0;
    size ??= fresh();
    for (const item of items) {
      if (item.group < 0) {
        fx[g] = item.x;
        fz[g] = item.z;
      } else {
        gx[item.group] = item.x + room(item.group);
        gz[item.group] = item.z + room(item.group);
      }
    }
    return size;
  };

  const freshBlocks = (items: Item[], gap: number): Size => {
    const n = items.length;
    const w = items.map((i) => i.w);
    const d = items.map((i) => i.d);
    const x = new Array<number>(n).fill(0);
    const z = new Array<number>(n).fill(0);
    const size = packBlocks(w, d, n, gap, LAYOUT.blockAspect, x, z);
    items.forEach((item, i) => {
      item.x = x[i]!;
      item.z = z[i]!;
    });
    return size;
  };

  /** Rings of the districts among `items` (`ZONE_RINGS` index, -1 for none), or null if none has one. */
  const ringsOf = (items: readonly Item[]): Int8Array | null => {
    if (!zonedDistricts) return null;
    const rings = new Int8Array(items.length).fill(-1);
    let any = false;
    items.forEach((item, k) => {
      const ring = item.group >= 0 ? zonedDistricts.get(h.id[item.group]!) : undefined;
      if (ring !== undefined) {
        rings[k] = ZONE_RINGS.indexOf(ring);
        any = true;
      }
    });
    return any ? rings : null;
  };

  const freshRings = (items: Item[], gap: number, rings: Int8Array): Size => {
    const n = items.length;
    const x = new Array<number>(n).fill(0);
    const z = new Array<number>(n).fill(0);
    const pack = ringForm === "bands" ? packRings : packAround;
    const size = pack(items.map((i) => i.w), items.map((i) => i.d), n, rings, gap, LAYOUT.blockAspect, x, z);
    items.forEach((item, i) => {
      item.x = x[i]!;
      item.z = z[i]!;
    });
    return size;
  };

  /**
   * True if the plan laid these items out with the rings they have now (`CityPlan.rings`; without a ring, or new, is
   * the middle). Only then are their lots kept: a changed ring lays the group out once again, as when surveyed anew,
   * and afterwards it keeps its lots however they grow.
   */
  const ringsAsPlanned = (items: readonly Item[], rings: Int8Array): boolean => {
    for (let k = 0; k < items.length; k++) {
      const item = items[k]!;
      const now = rings[k]! < 0 ? 1 : rings[k]!;
      const node = item.group >= 0 && item.plan ? planOf(item.group) : -1;
      const then = node >= 0 ? (index!.ringAt.get(node) ?? 1) : 1;
      if (now !== then) return false;
    }
    return true;
  };

  /** Districts in blocks, by their rings when the zoning gives any (core inside, edge outside; `ringForm`). */
  const arrangeBlocks = (g: number, node: number, items: Item[], gap: number, fresh: (pack: () => Size) => Size): Size => {
    const rings = ringsOf(items);
    if (!rings) return arrange(g, node, items, gap, () => fresh(() => freshBlocks(items, gap)));
    return arrange(g, node, items, gap, () => fresh(() => freshRings(items, gap, rings)), () => ringsAsPlanned(items, rings));
  };

  /**
   * The children of a region or of the land laid out fresh (`freshRanks`), by group: such a region can take another
   * shape for its parent (`refitRegion`). Unset for one carried forward from the plan.
   */
  const freshChildren: (Item[] | undefined)[] = new Array<Item[] | undefined>(groupCount);
  const rankZone = (g: number): number => (cityCount[g]! > 0 && testCount[g] === cityCount[g] ? 1 : 0);
  const rankedOf = (items: readonly Item[]): { sorted: Item[]; ranked: RankItem[] } => {
    // `items` are alphabetical; the sort is stable, so equal ranks stay alphabetical.
    const sorted = [...items].sort((a, b) => rankZone(a.group) - rankZone(b.group) || rankSum[a.group]! * cityCount[b.group]! - rankSum[b.group]! * cityCount[a.group]!);
    const ranked: RankItem[] = sorted.map((i) => ({ w: i.w, d: i.d, zone: rankZone(i.group), rankSum: rankSum[i.group]!, rankCount: Math.max(1, cityCount[i.group]!) }));
    return { sorted, ranked };
  };

  /**
   * A region laid out fresh, packed once more for the shape its parent wants (`Refit`): its lot is its content with its
   * pads and its room around it. `keep` makes it the region's: its children's lots and its size.
   */
  const refitRegion = (c: number): Refit | undefined => {
    const children = freshChildren[c];
    if (!children || h.kind[c] !== NodeKind.Region) return undefined;
    const padX = padAt(c, RimSide.West) + padAt(c, RimSide.East);
    const padZ = padAt(c, RimSide.North) + padAt(c, RimSide.South);
    const m = room(c);
    return (outer) => {
      const { sorted, ranked } = rankedOf(children);
      const x = new Array<number>(sorted.length).fill(0);
      const z = new Array<number>(sorted.length).fill(0);
      const size = packRanks(ranked, gapOf(h.kind[c]!), x, z, {
        score: (w, d) => outer.score(w + padX + 2 * m, d + padZ + 2 * m),
        area: outer.area,
        widths: outer.widths.map((w) => w - padX - 2 * m),
      });
      return {
        size: { w: size.w + padX + 2 * m, d: size.d + padZ + 2 * m },
        keep: () => {
          sorted.forEach((item, i) => {
            item.x = x[i]!;
            item.z = z[i]!;
            gx[item.group] = item.x + room(item.group);
            gz[item.group] = item.z + room(item.group);
          });
          gw[c] = size.w + padX;
          gd[c] = size.d + padZ;
        },
      };
    };
  };

  const freshRanks = (g: number, items: Item[], gap: number): Size => {
    const { sorted, ranked } = rankedOf(items);
    sorted.forEach((item, i) => {
      const refit = item.group >= 0 ? refitRegion(item.group) : undefined;
      if (refit) ranked[i]!.refit = refit;
    });
    const x = new Array<number>(sorted.length).fill(0);
    const z = new Array<number>(sorted.length).fill(0);
    const size = packRanks(ranked, gap, x, z);
    sorted.forEach((item, i) => {
      item.x = x[i]!;
      item.z = z[i]!;
      // A child region that took another shape for this group (`refitRegion`).
      item.w = ranked[i]!.w;
      item.d = ranked[i]!.d;
    });
    freshChildren[g] = items;
    return size;
  };

  // --- building fields ---------------------------------------------------------------------------------

  /**
   * Carries a building field forward from the plan: planned lots are kept, every other building takes the
   * free lot closest to its old lot or to its alphabetical neighbour. A building that is too large for any
   * free lot gets a strip added in the south of the field where that moves nothing, else one in the east on free land
   * of the district, else a few buildings of the field make room for it (`makeRoom`) where that moves fewer lots than
   * the strip in the south would (`growthCost`) and than the strip in the east would where the district widens
   * (`eastCost`: the groups around it widen on free land, lighter districts beside the field give way) and than the
   * strip in the north would (`northCost`), else the cheapest of those three strips (ties: south, east, north). A strip
   * in the north moves every lot of the field as much further from its northern border (`north` in the result), so the
   * buildings keep their place and the field grows north. Returns `null` if the district is full, that is if not even
   * the smallest regular lot is free any more; the district is then laid out again (rule 6).
   */
  const reconcileField = (g: number, node: number, list: number[], sizes: Int32Array, lx: Int32Array, lz: Int32Array, planned: Size): (Size & { north: number }) | null => {
    const n = list.length;
    // Streets between buildings follow their footprints (`STREETS`): each building keeps its yard (`Occupancy`).
    const yb = yardBefore;
    const ya = yardAfter;
    let width = planned.w;
    let depth = planned.d;
    let occupancy = new Occupancy(width, depth);
    // The plaza of the district stays free while the district is carried forward (`CityPlan.plazas`).
    let plaza: Box | null = null;
    const plazaAt = index!.plazaAt.get(node);
    if (plazaAt !== undefined) {
      const p = index!.plan.plazas!;
      const [px, pz, pw, pd] = [p[plazaAt]!, p[plazaAt + 1]!, p[plazaAt + 2]!, p[plazaAt + 3]!];
      if (isWhole(px, pz, pw, pd) && px >= 0 && pz >= 0 && pw > 0 && pd > 0 && px + pw <= width && pz + pd <= depth) {
        plaza = { x: px, z: pz, w: pw, d: pd };
        occupancy.markRect(px, pz, px + pw, pz + pd);
      }
    }
    const done = new Uint8Array(n);
    const oldX = new Int32Array(n);
    const oldZ = new Int32Array(n);
    const oldSize = new Int32Array(n);
    const placed: number[] = [];
    const pending: number[] = [];
    const rects = index!.plan.rects;
    const districtId = h.id[g]!;
    for (let k = 0; k < n; k++) {
      const node = planNode(index!, typeId(list[k]!), districtId);
      if (node >= 0) {
        const px = rects[node * 4]!;
        const pz = rects[node * 4 + 1]!;
        const ps = rects[node * 4 + 2]!;
        if (isWhole(px, pz, ps)) {
          // Kept where its yard is free: lots of a plan of this metric always are, the yards never overlap.
          if (ps === sizes[k] && occupancy.isFree(px, pz, ps)) {
            occupancy.mark(px, pz, ps);
            lx[k] = px;
            lz[k] = pz;
            done[k] = 1;
            placed.push(k);
            continue;
          }
          oldX[k] = px;
          oldZ[k] = pz;
          oldSize[k] = ps;
        }
      }
      pending.push(k);
    }
    if (placed.length === 0) return null;
    /** Metres the field grew to the north (`north`): every lot in it lies as much further south of its border. */
    let northward = 0;

    /**
     * The lots tried for a square of side s, per side: the six along every placed building (`seen` of `placed` so far),
     * without those found taken. A lot found taken stays taken while buildings are only added: the field only grows to
     * the east and south and keeps its cells, so the cells in its window stay. Only buildings that make room
     * (`makeRoom`) free land and move lots, and then all of this is forgotten (`forgetLots`). Lots west or north of
     * the field never come inside.
     */
    const tried = new Map<number, { x: number[]; z: number[]; seen: number; known: Set<number> }>();
    const forgetLots = (): void => tried.clear();

    /**
     * Free lot for a square of side s closest to the centre (cx, cz) / 2, or `null`: of the lots along the placed
     * buildings and the corner of the field, the free one with the least (cost, z, x). The order in which lots are
     * looked at does not matter, so the lots found taken in an earlier search are not looked at again (`tried`): in a
     * full district of thousands, most lots are taken, and a search would otherwise look at each of them again.
     */
    const search = (s: number, cx: number, cz: number): { x: number; z: number } | null => {
      let bestX = -1;
      let bestZ = -1;
      let bestCost = Infinity;
      /** False if the lot is taken for good (and may be forgotten), else true. */
      const consider = (x: number, z: number): boolean => {
        if (!occupancy.inside(x, z, s)) return x >= 0 && z >= 0;
        const dx = 2 * x + s - cx;
        const dz = 2 * z + s - cz;
        const cost = dx * dx + dz * dz;
        if (cost > bestCost || (cost === bestCost && (z > bestZ || (z === bestZ && x >= bestX)))) return true;
        if (!occupancy.isFree(x, z, s)) return false;
        bestX = x;
        bestZ = z;
        bestCost = cost;
        return true;
      };
      let lots = tried.get(s);
      if (!lots) {
        lots = { x: [], z: [], seen: 0, known: new Set<number>() };
        tried.set(s, lots);
      }
      const { x: tx, z: tz, known } = lots;
      let kept = 0;
      for (let i = 0; i < tx.length; i++) {
        const x = tx[i]!;
        const z = tz[i]!;
        if (!consider(x, z)) {
          known.delete(x * LOT_KEY + z);
          continue;
        }
        tx[kept] = x;
        tz[kept] = z;
        kept++;
      }
      tx.length = kept;
      tz.length = kept;
      // A lot along two buildings comes up twice; it is looked at once (`known`, the lots in `tx`/`tz`).
      const keep = (x: number, z: number): void => {
        const key = x * LOT_KEY + z;
        if (known.has(key) || !consider(x, z)) return;
        known.add(key);
        tx.push(x);
        tz.push(z);
      };
      for (let p = lots.seen; p < placed.length; p++) {
        const j = placed[p]!;
        const jx = lx[j]!;
        const jz = lz[j]!;
        const js = sizes[j]!;
        const after = js + ya(js) + yb(s);
        const before = ya(s) + yb(js) + s;
        keep(jx + after, jz);
        keep(jx, jz + after);
        keep(jx - before, jz);
        keep(jx, jz - before);
        keep(jx + after, jz + js - s);
        keep(jx + js - s, jz + after);
      }
      lots.seen = placed.length;
      consider(0, 0);
      return bestX < 0 ? null : { x: bestX, z: bestZ };
    };

    /**
     * Room for a square of side s that fits nowhere: the lot where the fewest buildings (at most `max`) give way and each
     * of them finds free land again in the field, nearest to its own lot, the largest first. Among equal numbers the lot
     * nearest the preferred centre (cx, cz) / 2 with the shortest moves wins. The corners tried are those of the field
     * and the lines along the placed lots (of the `MAKE_ROOM_NEAR` nearest the centre, in a large field). Returns the
     * lot and the moves (building, x, z), or null; the occupancy is as it was.
     */
    const makeRoom = (s: number, cx: number, cz: number, max: number): { x: number; z: number; moves: [number, number, number][] } | null => {
      if (max < 1 || !occupancy.inside(0, 0, s)) return null;
      const centreCost = (x: number, z: number, side: number, ox: number, oz: number): number => (2 * x + side - ox) ** 2 + (2 * z + side - oz) ** 2;
      const near = placed.length <= MAKE_ROOM_NEAR ? placed : [...placed].sort((u, v) => centreCost(lx[u]!, lz[u]!, sizes[u]!, cx, cz) - centreCost(lx[v]!, lz[v]!, sizes[v]!, cx, cz) || u - v).slice(0, MAKE_ROOM_NEAR);
      const xs = new Set<number>([0, width - s]);
      const zs = new Set<number>([0, depth - s]);
      for (const j of near) {
        const js = sizes[j]!;
        const after = js + ya(js) + yb(s);
        const before = ya(s) + yb(js) + s;
        for (const v of [lx[j]!, lx[j]! + after, lx[j]! + js - s, lx[j]! - before]) xs.add(v);
        for (const v of [lz[j]!, lz[j]! + after, lz[j]! + js - s, lz[j]! - before]) zs.add(v);
      }
      const xList = [...xs].filter((x) => x >= 0 && x + s <= width).sort((u, v) => u - v);
      const zList = [...zs].filter((z) => z >= 0 && z + s <= depth).sort((u, v) => u - v);
      // The field as it is, as a table of occupied cells summed from the north-west corner: the cells of any window are
      // counted in four reads. A corner tried clears the buildings that give way and marks the new lot and the lots they
      // move to; those few squares are counted on top (`isFreeNow`), so the occupancy itself is never touched. In a
      // district of thousands this answers the millions of questions "is this lot free?" without walking its cells.
      const count = placed.length;
      const ow = occupancy.width;
      const od = occupancy.depth;
      const table = new Int32Array((ow + 1) * (od + 1));
      for (let r = 0; r < od; r++) {
        let run = 0;
        for (let c = 0; c < ow; c++) {
          if (occupancy.taken(c, r)) run++;
          table[(r + 1) * (ow + 1) + c + 1] = table[r * (ow + 1) + c + 1]! + run;
        }
      }
      const occupied = (x0: number, z0: number, x1: number, z1: number): number =>
        x1 <= x0 || z1 <= z0 ? 0 : table[z1 * (ow + 1) + x1]! - table[z0 * (ow + 1) + x1]! - table[z1 * (ow + 1) + x0]! + table[z0 * (ow + 1) + x0]!;
      /** Squares (x, z, side) cleared and marked for the corner being tried; lots and their yards never overlap. */
      const cleared: number[] = [];
      const marked: number[] = [];
      /** `occupancy.isFree(x, z, t)` as if `cleared` were cleared and `marked` marked (each with its yard). */
      const isFreeNow = (x: number, z: number, t: number): boolean => {
        if (!occupancy.inside(x, z, t)) return false;
        const x0 = Math.max(0, x - yb(t));
        const x1 = Math.min(ow, x + t + ya(t));
        const z0 = Math.max(0, z - yb(t));
        const z1 = Math.min(od, z + t + ya(t));
        // A marked square whose yard reaches into the window: taken.
        for (let k = 0; k < marked.length; k += 3) {
          const ms = marked[k + 2]!;
          const mx = marked[k]! - yb(ms);
          const mz = marked[k + 1]! - yb(ms);
          const me = ms + yb(ms) + ya(ms);
          if (mx < x1 && x0 < mx + me && mz < z1 && z0 < mz + me) return false;
        }
        // Cells taken in the window, without those of the cleared squares and their yards.
        let n = occupied(x0, z0, x1, z1);
        for (let k = 0; k < cleared.length && n > 0; k += 3) {
          const qs = cleared[k + 2]!;
          const qx = cleared[k]! - yb(qs);
          const qz = cleared[k + 1]! - yb(qs);
          const qe = qs + yb(qs) + ya(qs);
          n -= occupied(Math.max(x0, qx), Math.max(z0, qz), Math.min(x1, qx + qe), Math.min(z1, qz + qe));
        }
        return n === 0;
      };
      /** The six lots for a square of side t along an anchor lot (ax, az) of side as, each the street apart. */
      const along = (ax: number, az: number, as: number, t: number, visit: (x: number, z: number) => void): void => {
        const after = as + ya(as) + yb(t);
        const before = ya(t) + yb(as) + t;
        visit(ax + after, az);
        visit(ax, az + after);
        visit(ax - before, az);
        visit(ax, az - before);
        visit(ax + after, az + as - t);
        visit(ax + as - t, az + after);
      };
      // The lots along the buildings of the field that are free in the field as it is, per side: (position in
      // `placed`, x, z). Found once per side. A lot along a building that stays is free for a corner tried exactly when
      // it is one of these and no marked square is in its way, or when the land a building gives way on is in its
      // window; those lots are found through the buckets below, so a corner never walks every building of the field.
      const freeAlong = new Map<number, Int32Array>();
      const freeAlongOf = (t: number): Int32Array => {
        let found = freeAlong.get(t);
        if (!found) {
          const out: number[] = [];
          for (let p = 0; p < count; p++) {
            const j = placed[p]!;
            along(lx[j]!, lz[j]!, sizes[j]!, t, (x, z) => {
              if (occupancy.inside(x, z, t) && occupied(Math.max(0, x - yb(t)), Math.max(0, z - yb(t)), Math.min(ow, x + t + ya(t)), Math.min(od, z + t + ya(t))) === 0) out.push(p, x, z);
            });
          }
          found = Int32Array.from(out);
          freeAlong.set(t, found);
        }
        return found;
      };
      // The buildings of the field in buckets of `BUCKET` metres by their north-west corner.
      const BUCKET = 16;
      const columns = Math.floor(ow / BUCKET) + 1;
      const rows = Math.floor(od / BUCKET) + 1;
      const buckets: number[][] = Array.from({ length: columns * rows }, () => []);
      let largest = 0;
      for (let p = 0; p < count; p++) {
        const j = placed[p]!;
        buckets[Math.floor(lz[j]! / BUCKET) * columns + Math.floor(lx[j]! / BUCKET)]!.push(p);
        largest = Math.max(largest, sizes[j]!);
      }
      /** Every building (position in `placed`) a lot of side t along which can have a cell of the square (qx, qz, qs) in its window. */
      const alongSquare = (qx: number, qz: number, qs: number, t: number, visit: (p: number) => void): void => {
        // A lot along (ax, az, as) lies in [ax - street - t, ax + as + street + t], its window a yard further out, and
        // the square cleared has its yard too: four yards at most.
        const reach = 2 * (YARD_BEFORE_MAX + YARD_AFTER_MAX) + t;
        const x0 = qx - largest - reach;
        const x1 = qx + qs + reach;
        const z0 = qz - largest - reach;
        const z1 = qz + qs + reach;
        for (let r = Math.max(0, Math.floor(z0 / BUCKET)); r <= Math.min(rows - 1, Math.floor(z1 / BUCKET)); r++) {
          for (let c = Math.max(0, Math.floor(x0 / BUCKET)); c <= Math.min(columns - 1, Math.floor(x1 / BUCKET)); c++) {
            for (const p of buckets[r * columns + c]!) {
              const j = placed[p]!;
              const ax = lx[j]!;
              const az = lz[j]!;
              const as = sizes[j]!;
              if (ax - reach < qx + qs && qx < ax + as + reach && az - reach < qz + qs && qz < az + as + reach) visit(p);
            }
          }
        }
      };
      /** The buildings that give way for the corner being tried. */
      let away = new Set<number>();
      /**
       * Free land for a square of side t nearest the centre (ox, oz) / 2, along a building that stays, along the `extra`
       * squares (x, z, side: the new lot, the lots moved to) or at the corner of the field. The nearest by (cost, z, x):
       * which lots are looked at first does not matter.
       */
      const nearestFree = (t: number, ox: number, oz: number, extra: readonly number[]): { x: number; z: number } | null => {
        let bx = -1;
        let bz = -1;
        let bc = Infinity;
        const consider = (x: number, z: number): void => {
          if (!occupancy.inside(x, z, t)) return;
          const c = centreCost(x, z, t, ox, oz);
          if (c > bc || (c === bc && (z > bz || (z === bz && x >= bx)))) return;
          if (!isFreeNow(x, z, t)) return;
          bx = x;
          bz = z;
          bc = c;
        };
        const free = freeAlongOf(t);
        for (let k = 0; k < free.length; k += 3) if (!away.has(placed[free[k]!]!)) consider(free[k + 1]!, free[k + 2]!);
        for (let k = 0; k < cleared.length; k += 3) {
          alongSquare(cleared[k]!, cleared[k + 1]!, cleared[k + 2]!, t, (p) => {
            const j = placed[p]!;
            if (!away.has(j)) along(lx[j]!, lz[j]!, sizes[j]!, t, consider);
          });
        }
        for (let k = 0; k < extra.length; k += 3) along(extra[k]!, extra[k + 1]!, extra[k + 2]!, t, consider);
        consider(0, 0);
        return bx < 0 ? null : { x: bx, z: bz };
      };
      // The buildings a lot at (x, z) hits are those it hits along x and along z. Both are found once per line, as bit
      // sets over `placed`, so a corner costs one AND of them instead of a walk over every building of the field (a
      // district of thousands has tens of thousands of corners).
      const words = (count + 31) >>> 5;
      const alongX = new Uint32Array(xList.length * words);
      const alongZ = new Uint32Array(zList.length * words);
      xList.forEach((x, a) => {
        for (let p = 0; p < count; p++) {
          const j = placed[p]!;
          if (lx[j]! - yb(sizes[j]!) < x + s + ya(s) && x - yb(s) < lx[j]! + sizes[j]! + ya(sizes[j]!)) alongX[a * words + (p >>> 5)]! |= 1 << (p & 31);
        }
      });
      zList.forEach((z, b) => {
        for (let p = 0; p < count; p++) {
          const j = placed[p]!;
          if (lz[j]! - yb(sizes[j]!) < z + s + ya(s) && z - yb(s) < lz[j]! + sizes[j]! + ya(sizes[j]!)) alongZ[b * words + (p >>> 5)]! |= 1 << (p & 31);
        }
      });
      const bits = (v: number): number => {
        v -= (v >>> 1) & 0x55555555;
        v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
        return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
      };
      let best: { x: number; z: number; moves: [number, number, number][]; cost: number } | null = null;
      for (let b = 0; b < zList.length; b++) {
        const z = zList[b]!;
        for (let a = 0; a < xList.length; a++) {
          const x = xList[a]!;
          // More than `limit` buildings in the way: not this corner (as many as the best so far at most).
          const limit = best ? Math.min(max, best.moves.length) : max;
          let hits = 0;
          for (let w = 0; w < words && hits <= limit; w++) hits += bits(alongX[a * words + w]! & alongZ[b * words + w]!);
          if (hits === 0 || hits > limit) continue;
          // The plaza gives way to nothing.
          if (plaza && overlaps(plaza, x - yb(s), z - yb(s), s + yb(s) + ya(s), s + yb(s) + ya(s), 0)) continue;
          // The buildings hit, in the order of `placed`.
          const hit: number[] = [];
          for (let w = 0; w < words; w++) {
            let v = alongX[a * words + w]! & alongZ[b * words + w]!;
            while (v !== 0) {
              const low = v & -v;
              hit.push(placed[(w << 5) + 31 - Math.clz32(low)]!);
              v ^= low;
            }
          }
          let cost = centreCost(x, z, s, cx, cz);
          if (best && hit.length === best.moves.length && cost >= best.cost) continue;
          away = new Set(hit);
          cleared.length = 0;
          marked.length = 0;
          for (const j of hit) cleared.push(lx[j]!, lz[j]!, sizes[j]!);
          // The new lot and the lots moved to are marked, and new land to build along.
          marked.push(x, z, s);
          const moves: [number, number, number][] = [];
          hit.sort((u, v) => sizes[v]! - sizes[u]! || u - v);
          for (const j of hit) {
            const to = nearestFree(sizes[j]!, 2 * lx[j]! + sizes[j]!, 2 * lz[j]! + sizes[j]!, marked);
            if (!to) break;
            marked.push(to.x, to.z, sizes[j]!);
            moves.push([j, to.x, to.z]);
            cost += centreCost(to.x, to.z, sizes[j]!, 2 * lx[j]! + sizes[j]!, 2 * lz[j]! + sizes[j]!);
          }
          // The field keeps building land: the smallest regular lot stays free, or the next building to come would
          // find the district full and lay it out again.
          const keepsLand = moves.length === hit.length && nearestFree(LAYOUT.minFreeLot, cx, cz, marked) !== null;
          if (!keepsLand) continue;
          if (!best || moves.length < best.moves.length || cost < best.cost) best = { x, z, moves, cost };
        }
      }
      return best && { x: best.x, z: best.z, moves: best.moves };
    };

    for (const k of pending) {
      const s = sizes[k]!;
      // Preferred centre (doubled, to stay in whole numbers): the old lot, else the alphabetical neighbour.
      let cx: number;
      let cz: number;
      let spot: { x: number; z: number } | null = null;
      if (oldSize[k]! > 0) {
        cx = 2 * oldX[k]! + oldSize[k]!;
        cz = 2 * oldZ[k]! + oldSize[k]!;
        // A building that changed its size class keeps its corner if the new footprint fits there.
        if (occupancy.isFree(oldX[k]!, oldZ[k]!, s)) spot = { x: oldX[k]!, z: oldZ[k]! };
      } else {
        let j = k - 1;
        while (j >= 0 && !done[j]) j--;
        if (j < 0) for (j = k + 1; j < n && !done[j]; j++);
        cx = 2 * lx[j]! + sizes[j]!;
        cz = 2 * lz[j]! + sizes[j]!;
      }
      spot ??= search(s, cx, cz);
      // A lot that covers a brownfield of the same footprint takes the brownfield itself: with streets by footprint, the
      // nearest free lot can lie a metre beside the lot a removed class left.
      if (spot) {
        const known = index!.plan.vacant;
        for (const at of index!.vacantAt.get(node) ?? []) {
          const [bx, bz, bs] = [known![at]!, known![at + 1]! + northward, known![at + 2]!];
          if (bs !== s || (bx === spot.x && bz === spot.z) || !overlaps({ x: bx, z: bz, w: bs, d: bs }, spot.x, spot.z, s, s, 0)) continue;
          if (isWhole(bx, bz) && occupancy.isFree(bx, bz, s)) {
            spot = { x: bx, z: bz };
            break;
          }
        }
      }
      if (!spot) {
        if (!search(LAYOUT.minFreeLot, cx, cz)) return null;
        // Only this building is too large. A strip for it in the south of the field moves nothing where the land
        // below is free; where it would push neighbours south (districts below the field, and further up), a few
        // buildings of this field make room instead, if that moves fewer lots.
        const at = index!.fieldAt.get(node);
        const box = at !== undefined ? planBox(index!.plan.fields, at) : null;
        // A strip in the east or south lies the widest street from everything in the field; one in the north as well.
        const gap = YARD_AFTER_MAX + yb(s);
        const pushes = box ? growthCost(g, -1, box, Math.max(0, depth + gap + s - box.d)) : 0;
        const east = pushes > 0 && box && s <= depth ? roomEast(g, box) >= width - box.w + gap + s : false;
        // Else the district may still grow east where nothing stands in the way at any level: only it and the groups
        // around it widen (`eastCost`), where the strip in the south would push neighbours.
        const wider = !east && pushes > 1 && box && s <= depth ? eastCost(g, -1, box, width - box.w + gap + s, n) : Infinity;
        // Or it grows north where that moves fewer lots (`northCost`): a strip in the north, the field and everything
        // in it keep their place, its neighbours in the north and further up move north, or nothing where there is
        // free land. The box of the field as it grew north so far, as `reconcile` will see it.
        const northBox = box && grownNorth(box, northward);
        const northGap = ya(s) + YARD_BEFORE_MAX;
        const up = !east && pushes > 0 && northBox ? northCost(g, -1, northBox, northGap + s) : Infinity;
        // Fewer buildings than the other ways move lots, and cheaper by how far they move (`moveCost`).
        const below = (cost: number): number => Math.ceil(cost) - 1;
        let room = pushes > 1 && !east ? makeRoom(s, cx, cz, Math.min(MAKE_ROOM_MAX, below(pushes), below(wider), below(up))) : null;
        if (room && room.moves.reduce((sum, [j, x, z]) => sum + moveCost(1, Math.hypot(x - lx[j]!, z - lz[j]!)), 0) >= Math.min(pushes, wider, up)) room = null;
        if (!room && up < pushes && up < wider) {
          // A strip in the north of the field: everything in it moves as much further south of its border.
          const k = northGap + s;
          forgetLots();
          occupancy = occupancy.resized(Math.max(width, s), depth + k, k);
          for (const j of placed) lz[j]! += k;
          for (let j = 0; j < n; j++) oldZ[j]! += k;
          if (plaza) plaza.z += k;
          cz += 2 * k;
          width = occupancy.width;
          depth = occupancy.depth;
          northward += k;
          spot = { x: Math.max(0, Math.min(width - s, Math.floor((cx - s) / 2))), z: 0 };
        } else if (east || (!room && wider < pushes)) {
          // A strip in the east of the field, on free land of the district, or of the groups that widen with it:
          // nothing moves.
          spot = { x: width + gap, z: Math.max(0, Math.min(depth - s, Math.floor((cz - s) / 2))) };
          occupancy = occupancy.resized(width + gap + s, depth);
          width = occupancy.width;
        } else if (room) {
          // Land is freed and lots move: the lots found taken may be free now.
          forgetLots();
          for (const [j] of room.moves) occupancy.clear(lx[j]!, lz[j]!, sizes[j]!);
          for (const [j, x, z] of room.moves) {
            occupancy.mark(x, z, sizes[j]!);
            lx[j] = x;
            lz[j] = z;
          }
          spot = { x: room.x, z: room.z };
        } else {
          // Add a strip for it in the south. South is where a district can grow: its neighbours hang from the
          // northern edge of their row, and the city keeps its land there.
          const wide = Math.max(width, s);
          spot = { x: Math.max(0, Math.min(wide - s, Math.floor((cx - s) / 2))), z: depth + gap };
          occupancy = occupancy.resized(wide, depth + gap + s);
          width = occupancy.width;
          depth = occupancy.depth;
        }
      }
      occupancy.mark(spot.x, spot.z, s);
      lx[k] = spot.x;
      lz[k] = spot.z;
      done[k] = 1;
      placed.push(k);
    }

    // Brownfields: lots whose building is gone, as long as nothing stands on them. Known ones are carried
    // forward, the lots of buildings that left this district since the plan was made are added.
    const lots: number[] = [];
    const leave = (x: number, z: number, s: number): void => {
      if (!isWhole(x, z, s) || s <= 0 || !occupancy.inside(x, z, s)) return;
      // Nothing stands on it: no lot and not the plaza (a yard may reach onto it, as the street did before).
      if (plaza && overlaps(plaza, x, z, s, s, 0)) return;
      for (const j of placed) if (overlaps({ x: lx[j]!, z: lz[j]!, w: sizes[j]!, d: sizes[j]! }, x, z, s, s, 0)) return;
      for (let k = 0; k < lots.length; k += 3) {
        if (x < lots[k]! + lots[k + 2]! && lots[k]! < x + s && z < lots[k + 1]! + lots[k + 2]! && lots[k + 1]! < z + s) return;
      }
      lots.push(x, z, s);
    };
    const known = index!.plan.vacant;
    for (const at of index!.vacantAt.get(node) ?? []) leave(known![at]!, known![at + 1]! + northward, known![at + 2]!);
    const here = new Set<string>();
    for (let k = 0; k < n; k++) here.add(typeId(list[k]!));
    for (const child of planChildren(index!, node)) {
      const id = index!.plan.ids[child]!;
      // Derived IDs (`~…`) are districts; everything else below a district is a building.
      if (id.startsWith("~") || here.has(id)) continue;
      leave(rects[child * 4]!, rects[child * 4 + 1]! + northward, rects[child * 4 + 2]!);
    }
    if (lots.length > 0) vacant[g] = lots;
    if (plaza) plazaOf[g] = plaza;
    return { w: width, d: depth, north: northward };
  };

  const layoutField = (g: number, node: number): Size => {
    const list = h.types[g]!;
    const n = list.length;
    const sizes = new Int32Array(n);
    for (let k = 0; k < n; k++) sizes[k] = footprint[list[k]!]!;
    const lx = new Int32Array(n);
    const lz = new Int32Array(n);
    let size: Size | null = null;
    northField[g] = 0;
    const offset = node >= 0 ? index!.fieldAt.get(node) : undefined;
    if (offset !== undefined) {
      const planned = planBox(index!.plan.fields, offset);
      const carried = planned && planned.w > 0 && planned.d > 0 ? reconcileField(g, node, list, sizes, lx, lz, { w: planned.w, d: planned.d }) : null;
      if (carried) {
        size = { w: carried.w, d: carried.d };
        northField[g] = carried.north;
      } else report.relaid.push(h.id[g]!);
    }
    if (size === null) {
      // Heights in lines (capped), as the buildings will stand: a district of many tall ones keeps its middle free.
      const heights = new Int32Array(n);
      let towers = 0;
      for (let k = 0; k < n; k++) {
        const t = list[k]!;
        if (options.generatedHeights === true || !(types.flags[t]! & TypeFlag.Generated)) heights[k] = Math.min(types.loc[t]!, derived.locCap);
        if (heights[k]! * (LAYOUT.heightAtCap / derived.locCap) >= LAYOUT.towerHeight) towers++;
      }
      const packed = packField(sizes, n, lx, lz, plazaSide(n, towers));
      size = { w: packed.w, d: packed.d };
      if (packed.plaza) plazaOf[g] = packed.plaza;
      // Without a plan, taller buildings take the more central lots of their footprint: around the plaza, if any.
      if ((!index || packed.plaza) && n > 1) placeSkylineInField(sizes, heights, n, lx, lz);
    }
    if (zonedTypes) {
      // Zoning: buildings at the square or at the edge trade lots with buildings of the same footprint.
      const want = new Uint8Array(n);
      for (let k = 0; k < n; k++) {
        const place = zonedTypes.get(typeId(list[k]!))?.place;
        want[k] = place === "square" ? PlaceWant.Square : place === "edge" ? PlaceWant.Edge : PlaceWant.Normal;
      }
      placeInField(sizes, n, lx, lz, want);
    }
    for (let k = 0; k < n; k++) {
      bx[list[k]!] = lx[k]!;
      bz[list[k]!] = lz[k]!;
    }
    return size;
  };

  // --- bottom-up: sizes and relative positions -----------------------------------------------------------
  for (let g = groupCount - 1; g >= 0; g--) {
    const kind = h.kind[g]!;
    const pad = padOf(kind);
    const node = planOf(g);
    let content: Size;
    if (kind === NodeKind.District) {
      if (stage === "site") continue;
      const items: Item[] = [];
      if (h.types[g]!.length > 0) {
        const field = layoutField(g, node);
        const offset = node >= 0 ? index!.fieldAt.get(node) : undefined;
        fw[g] = field.w;
        fd[g] = field.d;
        const plan = grownNorth(offset !== undefined ? planBox(index!.plan.fields, offset) : null, northField[g]!);
        items.push({ x: 0, z: 0, w: field.w, d: field.d, plan, group: -1, weight: h.types[g]!.length, done: false, evicted: false, north: plan ? northField[g]! : 0 });
      }
      for (const c of h.children[g]!) items.push(itemOf(c));
      content = arrangeBlocks(g, node, items, LAYOUT.districtGap, (pack) => pack());
    } else if (kind === NodeKind.City) {
      const p = h.project[g]!;
      rankSum[g] = derived.projectRank[p]!;
      cityCount[g] = 1;
      testCount[g] = projects.flags[p]! & ProjectFlag.Test ? 1 : 0;
      const items = stage === "site" ? [] : h.children[g]!.map(itemOf);
      const planned = node >= 0 ? planBox(index!.plan.rects, node * 4) : null;
      if (items.length === 0) {
        // Not analysed, without types, or the site stage: a plot. A known lot is kept.
        const side = (stage === "site" ? LAYOUT.sitePlot : LAYOUT.emptyCity) - 2 * pad;
        content = planned && planned.w >= 2 * pad && planned.d >= 2 * pad ? { w: planned.w - 2 * pad, d: planned.d - 2 * pad } : { w: side, d: side };
      } else {
        content = arrangeBlocks(g, node, items, LAYOUT.cityGap, (pack) => {
          const size = pack();
          // Building land for new districts, in the south of the city.
          return { w: size.w, d: size.d + Math.max(LAYOUT.cityReserveMin, Math.ceil(size.d * LAYOUT.cityReserve)) };
        });
      }
    } else {
      const items = h.children[g]!.map(itemOf);
      for (const c of h.children[g]!) {
        rankSum[g]! += rankSum[c]!;
        cityCount[g]! += cityCount[c]!;
        testCount[g]! += testCount[c]!;
      }
      content = arrange(g, node, items, gapOf(kind), () => freshRanks(g, items, gapOf(kind)));
    }
    gw[g] = content.w + padAt(g, RimSide.West) + padAt(g, RimSide.East);
    gd[g] = content.d + padAt(g, RimSide.North) + padAt(g, RimSide.South);
  }

  // --- colours: one family per region, one muted tone per city --------------------------------------------------
  const palette: string[] = [GROUND_COLOUR];
  const paletteIndex = new Map<string, number>([[GROUND_COLOUR, 0]]);
  const colour = new Uint16Array(groupCount);
  for (let g = 1; g < groupCount; g++) {
    const kind = h.kind[g]!;
    if (kind === NodeKind.District) colour[g] = colour[h.parent[g]!]!;
    if (kind !== NodeKind.City) continue;
    const region = h.parent[g]!;
    const tone = cityColour(region > 0 ? h.id[region]! : h.id[g]!, h.id[g]!);
    let i = paletteIndex.get(tone);
    if (i === undefined) {
      i = palette.length;
      palette.push(tone);
      paletteIndex.set(tone, i);
    }
    colour[g] = i;
  }

  // --- top-down: absolute positions, city package and plan -----------------------------------------------------
  let nodeCount = stage === "site" ? 0 : tc;
  for (let g = 0; g < groupCount; g++) if (stage !== "site" || h.kind[g]! !== NodeKind.District) nodeCount++;
  const source: CitySource = { provider: model.source.provider, solution: model.source.solution };
  if (model.source.revision !== undefined) source.revision = model.source.revision;
  const city = allocateCity(nodeCount, source, stage);
  const plan: CityPlan = { schema: PLAN_SCHEMA, metric: LAYOUT_METRIC, ids: new Array<string>(nodeCount), parents: new Array<number>(nodeCount), rects: new Array<number>(nodeCount * 4), fields: [] };
  const stringIndex = new Map<string, number>();
  const intern = (text: string): number => {
    let i = stringIndex.get(text);
    if (i === undefined) {
      i = city.strings.length;
      city.strings.push(text);
      stringIndex.set(text, i);
    }
    return i;
  };
  // The same for a string of the model's table: each one is looked up once, the names of buildings repeat.
  const internedRow = new Int32Array(strings.length).fill(-1);
  const internRow = (row: number): number => {
    let i = internedRow[row]!;
    if (i < 0) internedRow[row] = i = intern(strings[row]!);
    return i;
  };

  const perLine = LAYOUT.heightAtCap / derived.locCap;
  let maxHeight = 0;
  let cursor = 0;

  // --- townscape: what a building is for, its doors, how much it is used (townscape.ts) -------------------
  const full = stage === "full";
  const form = new Uint8Array(full ? nodeCount : 0);
  const traits = new Uint8Array(full ? nodeCount : 0);
  const fanIn = new Uint16Array(full ? nodeCount : 0);
  const brownfields: number[] = [];
  const plazas: number[] = [];
  const nodeOfGroup = new Int32Array(groupCount).fill(-1);
  const uiProject = new Uint8Array(projects.count);
  if (full) for (let p = 0; p < projects.count; p++) uiProject[p] = isUiProject(strings[projects.name[p]!]!) ? 1 : 0;
  const { members, edges } = model;
  const staticFlag = TypeFlag.Static;
  const townscape = (b: number, t: number, inTest: boolean): void => {
    const role = types.role[t]! >= 0 ? { value: strings[types.role[t]!]!, source: ORIGINS[types.roleSource[t]!]! } : undefined;
    const kind = TYPE_KINDS[types.kind[t]!]!;
    const rule = classifyBuilding({
      kind,
      name: strings[types.name[t]!]!,
      role,
      isStatic: (types.flags[t]! & staticFlag) !== 0,
      inTest,
      inUi: uiProject[types.project[t]!] === 1,
    });
    // Zoning: the user before the agent before the rules; a fact of the kind or the test project stays.
    const result = zonedTypes ? zonedForm(rule, kind, zonedTypes.get(typeId(t))) : rule;
    let publicMembers: number | null = null;
    if (members) {
      publicMembers = 0;
      for (let m = types.memberStart[t]!, end = types.memberStart[t + 1]!; m < end; m++) if (members.access[m] === PUBLIC_ACCESS) publicMembers++;
    }
    form[b] = result.form;
    traits[b] = packTraits(doorsFor(ACCESS_LEVELS[types.access[t]!]!, publicMembers), result.guessed);
    // Distinct types that depend on this one. The incoming edges are grouped by source, one row per kind.
    let dependants = 0;
    let previous = -1;
    for (let i = derived.inStart[t]!, end = derived.inStart[t + 1]!; i < end; i++) {
      const source = edges.from[derived.inEdge[i]!]!;
      if (source !== previous) dependants++;
      previous = source;
    }
    fanIn[b] = Math.min(0xffff, dependants);
  };
  const record = (i: number, id: string, parent: number, parentId: string | null, x: number, z: number, w: number, d: number): void => {
    plan.ids[i] = id;
    plan.parents[i] = parent;
    plan.rects[i * 4] = x;
    plan.rects[i * 4 + 1] = z;
    plan.rects[i * 4 + 2] = w;
    plan.rects[i * 4 + 3] = d;
    const node = index ? planNode(index, id, parentId) : -1;
    if (node < 0) report.placed++;
    else {
      const r = index!.plan.rects;
      if (r[node * 4] === x && r[node * 4 + 1] === z && r[node * 4 + 2] === w && r[node * 4 + 3] === d) report.kept++;
      else report.moved++;
    }
  };

  const emit = (g: number, parent: number, x: number, z: number): void => {
    const i = cursor++;
    nodeOfGroup[g] = i;
    const kind = h.kind[g]!;
    const id = h.id[g]!;
    const p = h.project[g]!;
    let flags = 0;
    if (p >= 0 && projects.flags[p]! & ProjectFlag.Test) flags |= Flag.Test;
    if (kind === NodeKind.City && !(projects.flags[p]! & ProjectFlag.Analyzed)) flags |= Flag.NotAnalyzed;
    city.kind[i] = kind;
    city.parent[i] = parent;
    city.idRef[i] = intern(id);
    city.labelRef[i] = intern(h.label[g]!);
    city.lot[i * 4] = x;
    city.lot[i * 4 + 1] = z;
    city.lot[i * 4 + 2] = gw[g]!;
    city.lot[i * 4 + 3] = gd[g]!;
    city.color[i] = colour[g]!;
    city.roof[i] = Roof.Flat;
    city.flags[i] = flags;
    record(i, id, parent, parent < 0 ? null : plan.ids[parent]!, gx[g]!, gz[g]!, gw[g]!, gd[g]!);
    if (margin[g]! > 0) (plan.margins ??= []).push(i, margin[g]!);
    if (rim[g]! > 0) (plan.rims ??= []).push(i, rim[g]!);
    const ring = zonedDistricts && kind === NodeKind.District ? zonedDistricts.get(id) : undefined;
    if (ring !== undefined) (plan.rings ??= []).push(i, ZONE_RINGS.indexOf(ring));

    const padX = padAt(g, RimSide.West);
    const padZ = padAt(g, RimSide.North);
    const list = stage === "site" ? [] : h.types[g]!;
    if (list.length > 0) {
      plan.fields.push(i, fx[g]!, fz[g]!, fw[g]!, fd[g]!);
      const fieldX = x + padX + fx[g]!;
      const fieldZ = z + padZ + fz[g]!;
      const inherited = flags & Flag.Test;
      const lots = vacant[g];
      if (lots) {
        plan.vacant ??= [];
        for (let k = 0; k < lots.length; k += 3) {
          plan.vacant.push(i, lots[k]!, lots[k + 1]!, lots[k + 2]!);
          brownfields.push(fieldX + lots[k]!, fieldZ + lots[k + 1]!, lots[k + 2]!, lots[k + 2]!);
        }
      }
      const square = plazaOf[g];
      if (square) {
        (plan.plazas ??= []).push(i, square.x, square.z, square.w, square.d);
        plazas.push(fieldX + square.x, fieldZ + square.z, square.w, square.d);
      }
      for (const t of list) {
        const b = cursor++;
        const s = footprint[t]!;
        const typeFlags = types.flags[t]!;
        const loc = types.loc[t]!;
        const counted = options.generatedHeights === true || !(typeFlags & TypeFlag.Generated);
        let f = inherited;
        if (typeFlags & TypeFlag.Abstract || types.kind[t] === INTERFACE_KIND) f |= Flag.Abstract;
        if (typeFlags & TypeFlag.Generated) f |= Flag.Generated;
        if (types.outer[t]! >= 0) f |= Flag.Nested;
        if (derived.isLandmark[t]) f |= Flag.Landmark;
        if (counted && loc > derived.locCap) f |= Flag.Spire;
        const height = counted ? Math.max(LAYOUT.minHeight, Math.min(loc, derived.locCap) * perLine) : LAYOUT.minHeight;
        city.kind[b] = NodeKind.Building;
        city.parent[b] = i;
        city.subtreeEnd[b] = b + 1;
        city.idRef[b] = internRow(types.id[t]!);
        city.labelRef[b] = internRow(types.name[t]!);
        city.lot[b * 4] = fieldX + bx[t]!;
        city.lot[b * 4 + 1] = fieldZ + bz[t]!;
        city.lot[b * 4 + 2] = s;
        city.lot[b * 4 + 3] = s;
        city.height[b] = height;
        city.color[b] = colour[g]!;
        city.roof[b] = ROOF_BY_KIND[TYPE_KINDS[types.kind[t]!]!];
        city.flags[b] = f;
        if (city.height[b]! > maxHeight) maxHeight = city.height[b]!;
        townscape(b, t, inherited !== 0);
        record(b, typeId(t), i, id, bx[t]!, bz[t]!, s, s);
      }
    }
    for (const c of h.children[g]!) {
      if (stage === "site" && h.kind[c] === NodeKind.District) continue;
      emit(c, i, x + padX + gx[c]!, z + padZ + gz[c]!);
    }
    city.subtreeEnd[i] = cursor;
  };
  emit(0, -1, 0, 0);

  city.palette = palette;
  city.bounds = { minX: 0, minZ: 0, maxX: gw[0]!, maxZ: gd[0]!, maxHeight };

  // --- landscape: belts of forest and water, mountains and coast; crossings on the finished lots -------------------
  const belts: Belt[] = [];
  for (let g = 1; g < groupCount; g++) {
    if (!belted[g] || nodeOfGroup[g]! < 0) continue;
    belts.push({ node: nodeOfGroup[g]!, kind: h.kind[g] === NodeKind.Region ? Landscape.Water : Landscape.Forest, width: margin[g]! + gapOf(h.kind[h.parent[g]!]!) / 2 });
  }
  city.areas = landscapeAreasOf(city, belts);

  if (full) {
    city.form = form;
    city.traits = traits;
    city.fanIn = fanIn;
    const pairs = cityPairs(derived, nodeOfGroup);
    const links = pairs.slice(0, CITY_LINKS_MAX);
    city.links = new Uint32Array(links.length * 3);
    links.forEach((p, k) => city.links!.set([p.from, p.to, Math.min(0xffffffff, p.locations)], k * 3));
    city.metresPerLine = perLine;
    if (brownfields.length > 0) city.brownfields = Float32Array.from(brownfields);
    if (plazas.length > 0) city.plazas = Float32Array.from(plazas);
    const { requests, needed } = crossingRequests(city, derived, pairs, nodeOfGroup, options.friends ?? []);
    // The ways the plan keeps (`CityPlan.ways`): each stays where it still holds; the others are laid anew.
    const idOf = (node: number): string => city.strings[city.idRef[node]!]!;
    /**
     * The way of the plan per request, with the shift of the content of the group it runs in since the plan: a group
     * that grew to the north, or got a rim on its north or west side, moved its corner while its
     * children kept their place, and a way kept relative to that corner would lie off them. The shift is the one most
     * children of the group that kept their size show between their lot now and in the plan; none where that is nought.
     */
    const keptCrossings = (ways: PlannedWays): (PlannedCrossing | undefined)[] => {
      const groupAt = new Int32Array(city.nodeCount).fill(-1);
      const nodeById = new Map<string, number>();
      for (let g = 0; g < groupCount; g++) {
        const node = nodeOfGroup[g]!;
        if (node < 0) continue;
        groupAt[node] = g;
        nodeById.set(h.id[g]!, node);
      }
      const shifts = new Map<number, [number, number] | null>();
      const shiftOf = (node: number): [number, number] | null => {
        if (shifts.has(node)) return shifts.get(node)!;
        let found: [number, number] | null = null;
        const g = groupAt[node]!;
        if (g >= 0 && index) {
          const L = city.lot;
          const [px, pz] = [padAt(g, RimSide.West, planRim), padAt(g, RimSide.North, planRim)];
          const count = new Map<string, number>();
          let best = 0;
          for (let c = node + 1; c < city.subtreeEnd[node]!; c = city.subtreeEnd[c]!) {
            const cg = groupAt[c]!;
            const pn = cg >= 0 ? planOf(cg) : -1;
            const r = pn >= 0 ? planBox(index.plan.rects, pn * 4) : null;
            if (!r || r.w !== L[c * 4 + 2] || r.d !== L[c * 4 + 3]) continue;
            const dx = L[c * 4]! - L[node * 4]! - px - r.x;
            const dz = L[c * 4 + 1]! - L[node * 4 + 1]! - pz - r.z;
            if (!Number.isInteger(dx) || !Number.isInteger(dz)) continue;
            const key = `${dx},${dz}`;
            const n = (count.get(key) ?? 0) + 1;
            count.set(key, n);
            if (n > best) {
              best = n;
              found = dx === 0 && dz === 0 ? null : [dx, dz];
            }
          }
        }
        shifts.set(node, found);
        return found;
      };
      return requests.map((r) => {
        const p = ways.crossings.get(crossingKey(idOf(r.from), idOf(r.to), r.footbridge === true));
        if (!p) return p;
        const node = nodeById.get(p.group);
        const shift = node !== undefined ? shiftOf(node) : null;
        return shift ? { ...p, shift } : p;
      });
    };
    const kept = planned ? keptCrossings(planned) : [];
    const laid = layCrossings(city, requests, kept);
    city.crossings = laid.crossings;
    city.crossingPath = laid.path;
    city.crossingsComplete = [...needed].every((key) => laid.laid.has(key));
    report.unrouted = laid.unrouted;
    const ways: PlanWayEntry[] = [];
    laid.ways.forEach((way, k) => {
      const c = laid.crossings;
      ways.push({ ...way, kind: c[k * CROSSING_STRIDE] === Crossing.Footbridge ? PlanWay.Footbridge : PlanWay.Crossing, from: c[k * CROSSING_STRIDE + 2]!, to: c[k * CROSSING_STRIDE + 3]! });
    });
    report.waysKept = laid.kept;
    report.waysRepaired = laid.repaired;
    report.waysLaid = laid.ways.length - laid.kept - laid.repaired;

    // --- abroad: harbour, neighbour countries, border crossings, outside the land (abroad.ts) ----------------
    const gates: string[] = [];
    const passes: number[] = [];
    const countries: number[] = [];
    if (options.abroad) {
      const typesOf = new Int32Array(projects.count);
      for (let t = 0; t < tc; t++) typesOf[types.project[t]!]!++;
      const roads: AbroadWays = { gateKeys: [], ways: [], kept: 0 };
      if (planned) {
        roads.planned = (from, gate) => planned.roads.get(roadKey(idOf(from), gate)) ?? null;
        roads.pass = (gate) => planned.passes.get(gate) ?? null;
        roads.country = (gate) => planned.countries.get(gate) ?? null;
      }
      city.abroad = layAbroad(
        city,
        options.abroad,
        {
          nodeOf: (id) => {
            const p = model.projectIndex.get(id);
            return p === undefined ? -1 : nodeOfGroup[h.projectGroup[p]!] ?? -1;
          },
          typesOf: (id) => {
            const p = model.projectIndex.get(id);
            return p === undefined ? 0 : typesOf[p]!;
          },
        },
        roads,
      );
      city.abroad.roads.forEach((road, k) => ways.push({ ...roads.ways[k]!, kind: PlanWay.Road, from: road.from, to: road.gate }));
      city.abroad.gates.forEach((gate, k) => {
        gates.push(roads.gateKeys[k]!);
        passes.push(gate.side === "north" ? 0 : 1, gate.side === "north" ? gate.pass.x + gate.pass.w / 2 : gate.pass.z + gate.pass.d / 2);
      });
      // The countries with their crossings in the order of their plots (`CityPlan.countries`).
      for (const c of city.abroad.countries) {
        if (c.gates.length === 0) continue;
        countries.push(c.side === "north" ? 0 : 1, c.side === "north" ? c.x : c.z, c.gates.length, ...c.gates);
      }
      report.waysKept += roads.kept;
      report.waysRepaired += roads.repaired ?? 0;
      report.waysLaid += city.abroad.roads.length - roads.kept - (roads.repaired ?? 0);
    }
    if (ways.length > 0) plan.ways = writeWays(ways);
    if (gates.length > 0) {
      plan.gates = gates;
      plan.passes = passes;
      if (countries.length > 0) plan.countries = countries;
    }
  }
  const groupOfNode = new Map<number, number>();
  for (let g = 0; g < groupCount; g++) if (nodeOfGroup[g]! >= 0) groupOfNode.set(nodeOfGroup[g]!, g);
  return { result: { city, plan, report }, groupOfNode };
}

/** A role in the landscape: the children of the land and of regions have a belt. */
function hasBelt(h: Derived["hierarchy"], g: number): boolean {
  const parent = h.parent[g]!;
  return parent >= 0 && (h.kind[parent] === NodeKind.Land || h.kind[parent] === NodeKind.Region) && (h.kind[g] === NodeKind.City || h.kind[g] === NodeKind.Region);
}

/**
 * The margin of every group: 0 for groups without a belt (districts, the land, `belted` 0), otherwise one of
 * `LAYOUT.margins`.
 * A group the plan knows keeps its margin (`known` returns it, or -1 for an unknown group). A new one gets it from
 * the share of its dependencies (both directions, in code locations) that stay with its neighbours: the more, the
 * narrower. Without neighbours, and in the site stage where no dependencies are known, there is none.
 */
function marginsOf(derived: Derived, stage: CityPackage["stage"], known: (g: number) => number): { margin: Int32Array; belted: Uint8Array } {
  const h = derived.hierarchy;
  const margin = new Int32Array(h.count).fill(-1);
  const withNeighbours = new Uint8Array(h.count);
  for (let g = 1; g < h.count; g++) {
    if (!hasBelt(h, g)) continue;
    margin[g] = 0;
    withNeighbours[g] = h.children[h.parent[g]!]!.filter((c) => hasBelt(h, c)).length > 1 ? 1 : 0;
  }
  // Locations that leave a group, and those of them that go to a neighbour (another child of the same parent).
  const out = new Float64Array(h.count);
  const near = new Float64Array(h.count);
  if (stage === "full") {
    const inside = (g: number, c: number) => c >= g && c < h.subtreeEnd[g]!;
    const { cityEdges } = derived;
    for (let e = 0; e < cityEdges.count; e++) {
      const ends = [cityEdges.from[e]!, cityEdges.to[e]!];
      const loc = cityEdges.locations[e]!;
      for (let side = 0; side < 2; side++) {
        const other = ends[1 - side]!;
        for (let g = ends[side]!; g > 0; g = h.parent[g]!) {
          if (inside(g, other)) break;
          if (margin[g]! < 0) continue;
          out[g]! += loc;
          if (inside(h.parent[g]!, other)) near[g]! += loc;
        }
      }
    }
  }
  const [none, middle, widest] = LAYOUT.margins;
  const [closely, somewhat] = LAYOUT.marginShare;
  for (let g = 1; g < h.count; g++) {
    if (margin[g]! < 0) continue;
    const kept = known(g);
    if (kept >= 0) margin[g] = kept;
    else if (stage !== "full" || !withNeighbours[g]) margin[g] = none;
    else {
      const share = out[g]! > 0 ? near[g]! / out[g]! : 0;
      margin[g] = share >= closely ? none : share >= somewhat ? middle : widest;
    }
  }
  const belted = new Uint8Array(h.count);
  for (let g = 0; g < h.count; g++) {
    belted[g] = margin[g]! >= 0 ? 1 : 0;
    if (margin[g]! < 0) margin[g] = 0;
  }
  return { margin, belted };
}

interface CityPair {
  /** Nodes of the two cities. */
  from: number;
  to: number;
  /** Groups of the two cities. */
  fromGroup: number;
  toGroup: number;
  locations: number;
}

/**
 * All connections between two cities: all kinds of relations summed per direction, the strongest first. The first
 * `CITY_LINKS_MAX` are the main connections of the package (`links`). The same data `overviewArcs` answers from, so
 * the cars a view parks on the streets between cities and the arcs of the overview tell the same story.
 */
function cityPairs(derived: Derived, nodeOfGroup: Int32Array): CityPair[] {
  const { cityEdges } = derived;
  const pairs: CityPair[] = [];
  for (let e = 0; e < cityEdges.count; e++) {
    const fromGroup = cityEdges.from[e]!;
    const toGroup = cityEdges.to[e]!;
    const from = nodeOfGroup[fromGroup]!;
    const to = nodeOfGroup[toGroup]!;
    if (from < 0 || to < 0) continue;
    // Sorted by (from, to, kind): the kinds of one pair follow each other.
    const last = pairs[pairs.length - 1];
    if (last && last.from === from && last.to === to) last.locations += cityEdges.locations[e]!;
    else pairs.push({ from, to, fromGroup, toGroup, locations: cityEdges.locations[e]! });
  }
  pairs.sort((a, b) => b.locations - a.locations || a.from - b.from || a.to - b.to);
  return pairs;
}

/**
 * What gets a crossing, in this order: the main connections (one each), then for every two sides that depend on each
 * other but have no crossing yet, as soon as one of them is a region, their strongest connection (`Minor`), then the
 * back doors (footbridges). The sides of a pair are the children of the lowest group that holds both cities.
 */
function crossingRequests(
  city: CityPackage,
  derived: Derived,
  pairs: readonly CityPair[],
  nodeOfGroup: Int32Array,
  friends: readonly { from: string; to: string }[],
): { requests: CrossingRequest[]; needed: Set<string> } {
  const { model, hierarchy: h, projectEdges, projectRank } = derived;
  const projects = model.projects.count;
  const flow = new Map<number, (typeof projectEdges)[number]["flow"]>();
  for (const e of projectEdges) flow.set(e.from * projects + e.to, e.flow);
  const flagsOf = (p: CityPair) => flowFlags(flow.get(h.project[p.fromGroup]! * projects + h.project[p.toGroup]!));

  const depth = new Int32Array(h.count);
  for (let g = 1; g < h.count; g++) depth[g] = depth[h.parent[g]!]! + 1;
  /** The two sides of a pair of cities: ancestors just below their lowest common group. */
  const sidesOf = (a: number, b: number): [number, number] => {
    while (depth[a]! > depth[b]!) a = h.parent[a]!;
    while (depth[b]! > depth[a]!) b = h.parent[b]!;
    while (h.parent[a] !== h.parent[b]) {
      a = h.parent[a]!;
      b = h.parent[b]!;
    }
    return [a, b];
  };
  const keyOf = (a: number, b: number) => (a < b ? a * h.count + b : b * h.count + a);

  const requests: CrossingRequest[] = [];
  const covered = new Set<number>();
  const main = Math.min(CITY_LINKS_MAX, pairs.length);
  for (let k = 0; k < main; k++) {
    const p = pairs[k]!;
    const [a, b] = sidesOf(p.fromGroup, p.toGroup);
    covered.add(keyOf(a, b));
    requests.push({ from: p.from, to: p.to, locations: p.locations, flags: flagsOf(p) });
  }
  // Every pair of sides with a region that depends on each other must get a crossing. The remaining connections, still
  // strongest first: the first one per pair of sides is its strongest. It is laid only if the pair has no crossing yet,
  // also when a main connection of the pair found no way. Pairs without a main connection count against the cap.
  const needed = new Set<string>();
  const minor = new Map<number, { pair: CityPair; total: number; covered: boolean }>();
  for (let k = 0; k < pairs.length; k++) {
    const p = pairs[k]!;
    const [a, b] = sidesOf(p.fromGroup, p.toGroup);
    if (h.kind[a] !== NodeKind.Region && h.kind[b] !== NodeKind.Region) continue;
    const na = nodeOfGroup[a]!;
    const nb = nodeOfGroup[b]!;
    needed.add(na < nb ? `${na}:${nb}` : `${nb}:${na}`);
    if (k < main) continue;
    const key = keyOf(a, b);
    const known = minor.get(key);
    if (known) known.total += p.locations;
    else minor.set(key, { pair: p, total: p.locations, covered: covered.has(key) });
  }
  const order = (u: { pair: CityPair; total: number }, v: { pair: CityPair; total: number }) => v.total - u.total || u.pair.from - v.pair.from || u.pair.to - v.pair.to;
  const all = [...minor.values()];
  const extra = [...all.filter((m) => m.covered), ...all.filter((m) => !m.covered).sort(order).slice(0, MINOR_CROSSINGS_MAX)].sort(order);
  for (const { pair } of extra) requests.push({ from: pair.from, to: pair.to, locations: pair.locations, flags: flagsOf(pair) | CrossingFlag.Minor, ifUncovered: true });

  // Back doors, by city node, without repeats.
  const doors: [number, number, number][] = [];
  const seen = new Set<number>();
  for (const f of friends) {
    const pf = model.projectIndex.get(f.from);
    const pt = model.projectIndex.get(f.to);
    if (pf === undefined || pt === undefined || pf === pt) continue;
    const from = nodeOfGroup[h.projectGroup[pf]!]!;
    const to = nodeOfGroup[h.projectGroup[pt]!]!;
    if (from < 0 || to < 0 || seen.has(from * city.nodeCount + to)) continue;
    seen.add(from * city.nodeCount + to);
    doors.push([from, to, projectRank[pf]! < projectRank[pt]! ? CrossingFlag.Against : 0]);
  }
  doors.sort((u, v) => u[0] - v[0] || u[1] - v[1]);
  for (const [from, to, flags] of doors) requests.push({ from, to, locations: 0, flags, footbridge: true });
  return { requests, needed };
}

/**
 * A muted tone per city. The hue family comes from the region that holds the city (or from the city itself
 * if it lies directly in the land), the shade from the city. Both are hashes of the IDs, so a city keeps its
 * colour when other projects come and go.
 */
function cityColour(familyId: string, cityId: string): string {
  const family = hashString(familyId);
  const own = hashString(cityId);
  const hue = ((family % 24) * 15 + (((own >>> 8) % 5) - 2) * 10 + 360) % 360;
  const lightness = 0.5 + (((own >>> 16) % 3) - 1) * 0.08;
  const saturation = (own >>> 24) % 2 === 0 ? 0.26 : 0.36;
  return hslToHex(hue, saturation, lightness);
}

function hslToHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number): string => {
    const k = (n + h / 30) % 12;
    const value = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255).toString(16).padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}
