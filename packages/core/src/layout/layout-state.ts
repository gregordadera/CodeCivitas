/**
 * The state of one layout pass: the lots of every group and building as they are worked out, the readers of the
 * plan, the margins of the landscape and the free land the plan leaves around each group. The other parts of a pass
 * read and write it through the object `passState` returns.
 */

import { NodeKind, type CityPackage } from "../city.js";
import type { Derived } from "../derive.js";
import { hasZoning, type RingForm } from "../zoning.js";
import { RimSide } from "./landscape.js";
import type { Box } from "./pack.js";
import { FOOTPRINTS, LAYOUT } from "./params.js";
import { planNode, type PlanIndex } from "./plan.js";
import { gapOf, isWhole, padOf, type Item, type LayoutOptions, type LayoutReport } from "./layout-common.js";

/** The state of a pass (`passState`). */
export type PassState = ReturnType<typeof passState>;

/** Sets up a pass: everything the parts share, and the margins and the free land south of every group by the plan. */
export function passState(
  derived: Derived,
  options: LayoutOptions,
  stage: CityPackage["stage"],
  index: PlanIndex | null,
  planRim: Uint8Array,
  rim: Uint8Array,
) {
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
   * moved as much further from its northern border and so kept its place. Written by `arrange` (`layout-arrange.ts`)
   * with what `reconcile` carried, and by `layoutField` (`layout-field.ts`) with what `reconcileField` carried; read by
   * `itemOf` here and by the pass (`layout-pass.ts`) for the field of a district.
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
  return {
    derived,
    options,
    stage,
    index,
    planRim,
    rim,
    model,
    h,
    types,
    projects,
    strings,
    groupCount,
    tc,
    padAt,
    zonedTypes,
    zonedDistricts,
    ringForm,
    report,
    typeId,
    gx,
    gz,
    gw,
    gd,
    fx,
    fz,
    fw,
    fd,
    bx,
    bz,
    footprint,
    rankSum,
    cityCount,
    testCount,
    vacant,
    plazaOf,
    planBox,
    planOf,
    margin,
    belted,
    room,
    plannedItem,
    north,
    northField,
    grownNorth,
    itemOf,
    roomSouth,
    nodesIn,
    plannedDepth,
    roomEast,
  };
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
