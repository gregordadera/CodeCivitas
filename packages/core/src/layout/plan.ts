/**
 * The city plan: the memory of the layout (rule 5).
 *
 * A plan records where every node sits **relative to its parent**. That is what makes it cheap to carry
 * forward: when a district has to move, its buildings keep their entries; when a class is added, one entry
 * is added.
 *
 * `layoutCity` takes a plan and returns the plan for the city it produced:
 *
 * - A node that is in the plan under the same parent keeps its lot.
 * - A new building takes free land in its district, as close as possible to its alphabetical neighbour.
 * - A removed building simply leaves its lot free (a brownfield that later buildings may use). The plan
 *   remembers these lots in `vacant`, so a view can tell them from land that was never built on.
 * - A building whose size class changed stays where it is if the new footprint fits, otherwise it moves
 *   within its district.
 * - A building that is too large for every free lot gets a strip added to the building field of its district: in the
 *   south where the land below is free, else in the east where the district has free land there. Where either would
 *   push other lots aside, a few buildings of the field (at most six) move to free land of the field instead and make
 *   room, if that moves fewer lots and the field keeps building land; otherwise the strip goes south as before.
 * - Only when a district is full (not even the smallest regular lot is free) is that district laid out
 *   again (rule 6).
 * - A group that grows keeps its corner; its parent grows with it. Growth goes south: neighbours in the way
 *   move south by the same amount, unless the grown group itself moving to a strip in the south of its parent moves
 *   fewer lots (counted by the plan, further up included). Where lots collide in another way, the one with fewer
 *   buildings moves to free land. Nothing else moves.
 *
 * - Cities and regions keep the margin of landscape around them (`margins`), even if their dependencies change.
 * - Regions and the land keep the wider shore along the sides of their inner border that got one (`rims`).
 * - Districts with a ring of the zoning keep their lots while their rings are those the plan lists (`rings`);
 *   a changed ring lays the districts of that parent out once again, around a middle.
 * - Where there is a choice how to make room (free land, a strip, a push, buildings that make room, growth to the east
 *   or north), the layout takes the cheapest by the lots that move and how far: a lot that moves d metres counts
 *   1 + d / 150, so a region does not jump hundreds of metres to spare a few buildings a few metres.
 * - The ways (crossings, roads abroad) and the passes of the border crossings stay where they are while they hold
 *   (`ways`, `gates`, `passes`): a way is laid anew only where one of its ends moved or something new
 *   stands on it; a new way may share the tracks of the kept ones. How ways are found may change; a kept way does not.
 *   A way whose side grew over its end or moved its edge off it is mended at its ends first.
 * - The neighbour countries abroad keep their side, their place along it and the order of their plots (`countries`), so
 * they do not follow their cities when those grow or are laid out anew.
 *
 * Without a plan, or with a plan made under another `metric`, the city is laid out from scratch
 * ("survey again", rule 7); from a plan of another metric or schema the buildings keep their arrangement in their
 * districts (`plan-carry.ts`). Same model and same plan always give the same city.
 *
 * Storing the plan is the server's business; it is plain JSON. The layout itself takes a renamed type
 * for a removed and a new one; `followPlan` rewrites the plan with a comparison of the two models first, so a
 * renamed type keeps its lot.
 */

import type { PlannedCountry } from "./abroad.js";
import { RimSide, type PlannedCrossing, type PlannedWay } from "./landscape.js";
import { keepsStreet, Occupancy, streetOf, yardAfter, yardBefore } from "./pack.js";
import { LAYOUT, LAYOUT_METRIC } from "./params.js";

export const PLAN_SCHEMA = "codecivitas.plan/0.1" as const;

export interface CityPlan {
  schema: typeof PLAN_SCHEMA;
  /** Measures and rules the plan was made with, see `LAYOUT_METRIC`. */
  metric: string;
  /** Node IDs in the order of the city package: land, regions, cities, districts and buildings. */
  ids: string[];
  /** Index of the parent in `ids`, -1 for the land. */
  parents: number[];
  /**
   * Four numbers per node: x, z, width, depth in metres. Groups are relative to the content area of their
   * parent, buildings relative to the building field of their district.
   */
  rects: number[];
  /**
   * Building fields of districts, five numbers each: node index, then x, z, width, depth relative to the
   * content area of the district.
   */
  fields: number[];
  /**
   * Lots that removed buildings left behind (brownfields), four numbers each: index of the district in
   * `ids`, then x, z and side relative to its building field. A lot stays listed until a building takes it or
   * the district is laid out again. Left out while there are none.
   */
  vacant?: number[];
  /**
   * Squares kept free in the middle of a district of many tall buildings (`LAYOUT.plazaSides`, since metric ccl-6), five
   * numbers each: index of the district in `ids`, then x, z, width and depth relative to its building field. No building
   * takes one while the district is carried forward; a district laid out again decides anew. Left out while there are
   * none.
   */
  plazas?: number[];
  /**
   * Margins of cities and regions (the landscape around them beyond the half gap, see `LAYOUT.margins`), two
   * numbers each: index in `ids`, margin in metres. Only margins above zero are listed; a node not listed has none.
   * The next layout keeps them, so a forest keeps its width until the city is surveyed again.
   */
  margins?: number[];
  /**
   * Sides of the inner border of regions and the land with a wider shore (`LAYOUT.rim`, since metric ccl-4), two
   * numbers each: index in `ids`, then the sides as bits (1 north, 2 east, 4 south, 8 west, `RimSide`). The content of
   * the group lies this much further from those sides, so `rects` of its children and its own width and depth count
   * them. Only groups with a side are listed. The next layout keeps them and may add sides, never takes one away.
   */
  rims?: number[];
  /**
   * Rings of districts (`LayoutOptions.zoning`) the layout followed, two numbers each: index in `ids`, then the
   * ring (0 core, 1 middle, 2 edge, `ZONE_RINGS`). Only districts with a ring are listed, and the list is left out
   * while there are none. A group whose children now have other rings than listed here is laid out once again (as
   * when surveyed anew); one whose rings are as listed keeps its lots, however they grew.
   */
  rings?: number[];
  /**
   * The ways laid on these lots: the crossings between cities and regions (roads, bridges,
   * ferries, footbridges) and the roads from cities to their border crossings abroad, so the next layout keeps each
   * one point for point while it holds (`wayHolds`: both ends where they were, nothing new on it) and lays anew only
   * the others, whatever rules find ways by then. Per way: the kind and bits (`PlanWay`), the node of the dependent
   * city, the node of the city it depends on (for a road abroad: the index of its border crossing in `gates`), the
   * width, the metres of its deck in water other than the belts of its own two sides, the number of points, then the
   * points relative to the corner of the lot of the lowest group holding both cities (the land for a road abroad):
   * the first point (x, z), then for every further point only the coordinate that changes, the axes taking turns from
   * the first stretch (`PlanWay.AlongZ`: it runs along z), or every point in full (`PlanWay.Full`). Left out while
   * there are none; a plan without it lays every way anew once and keeps them from then on.
   */
  ways?: number[];
  /**
   * Keys of the border crossings abroad (`CityAbroad.gates`, in their order): `p|<path of the project, lower case>` or
   * `u|<kind>|<key of the unresolved reference>`. The roads abroad in `ways` lead to one of them by its index. Left out
   * while there are none.
   */
  gates?: string[];
  /**
   * Where the pass of each border crossing of `gates` lies, two numbers each: the side (0 north, 1 west), then the
   * centre of the pass along that side (x in the north, z in the west). The next layout keeps a pass where it is, on the
   * same side, unless a new pass needs the room, so its roads stay. Left out with `gates`.
   */
  passes?: number[];
  /**
   * Where the neighbour countries abroad lie, per country: the side (0 north, 1 west), its start
   * along that side (x in the north, z in the west), the number n of its border crossings, then their n indices in
   * `gates` in the order of their plots. The next layout keeps a country at its place on its side while it fits there
   * and its plots in that order while it has the same projects, so neither follows its cities when they grow or are laid
   * out anew. Left out with `gates`; a plan without it places the countries by their cities once and keeps them from
   * then on.
   */
  countries?: number[];
}

/** The first number of a way in `CityPlan.ways`: its kind in the low two bits, then flags. */
export const PlanWay = {
  /** A road, bridge or ferry between two sides. */
  Crossing: 0,
  /** A back door between two cities (`InternalsVisibleTo`). */
  Footbridge: 1,
  /** A road from a city to the inner end of the pass of its border crossing. */
  Road: 2,
  /** The first stretch runs along z; without it along x. */
  AlongZ: 4,
  /** Every point in full (x, z), for a way whose stretches do not take turns. */
  Full: 8,
  /** Laid narrower than its connection asks, since no way of that width was found. */
  Narrowed: 16,
} as const;

/** One way of `CityPlan.ways`, read. */
export interface PlanWayEntry extends PlannedWay {
  /** `PlanWay.Crossing`, `Footbridge` or `Road`. */
  kind: number;
  /** Plan index of the dependent city. */
  from: number;
  /** Plan index of the city it depends on; for a road abroad, the index of its gate in `CityPlan.gates`. */
  to: number;
}

/** The ways in the compact form of `CityPlan.ways` (`readWays` reads them back). */
export function writeWays(ways: readonly PlanWayEntry[]): number[] {
  const out: number[] = [];
  for (const w of ways) {
    const p = w.points;
    const n = p.length / 2;
    if (n < 2 || p.length % 2 !== 0) continue;
    // The axes take turns: each stretch changes one coordinate, the other one from the stretch before.
    const alongZ = p[0] === p[2];
    let turns = true;
    for (let k = 1; k < n && turns; k++) {
      const z = (k - 1) % 2 === 0 === alongZ;
      if (z ? p[k * 2] !== p[k * 2 - 2] || p[k * 2 + 1] === p[k * 2 - 1] : p[k * 2 + 1] !== p[k * 2 - 1] || p[k * 2] === p[k * 2 - 2]) turns = false;
    }
    const head = w.kind | (w.narrowed ? PlanWay.Narrowed : 0) | (turns ? (alongZ ? PlanWay.AlongZ : 0) : PlanWay.Full);
    out.push(head, w.from, w.to, w.width, w.wet, n);
    if (!turns) out.push(...p);
    else {
      out.push(p[0]!, p[1]!);
      for (let k = 1; k < n; k++) out.push((k - 1) % 2 === 0 === alongZ ? p[k * 2 + 1]! : p[k * 2]!);
    }
  }
  return out;
}

/** The ways of a plan (`CityPlan.ways`); a broken list has none from the first broken entry on. */
export function readWays(plan: Pick<CityPlan, "ways" | "ids" | "gates">): PlanWayEntry[] {
  const out: PlanWayEntry[] = [];
  const w = plan.ways;
  if (!Array.isArray(w)) return out;
  const nodes = plan.ids.length;
  const gates = Array.isArray(plan.gates) ? plan.gates.length : 0;
  const whole = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) < hi;
  for (let k = 0; k + 6 <= w.length; ) {
    const [head, from, to, width, wet, n] = w.slice(k, k + 6);
    if (!whole(head, 0, 32) || (head & 3) === 3 || !whole(from, 0, nodes) || !whole(n, 2, 1e5) || !whole(width, 1, 1e3) || typeof wet !== "number" || !(wet >= 0)) break;
    const kind = head & 3;
    if (!whole(to, 0, kind === PlanWay.Road ? gates : nodes)) break;
    const full = (head & PlanWay.Full) !== 0;
    const size = full ? 2 * n : n + 1;
    if (k + 6 + size > w.length) break;
    const raw = w.slice(k + 6, k + 6 + size);
    if (!raw.every((v) => typeof v === "number" && Number.isFinite(v))) break;
    let points: number[];
    if (full) points = raw;
    else {
      points = [raw[0]!, raw[1]!];
      const alongZ = (head & PlanWay.AlongZ) !== 0;
      for (let i = 1; i < n; i++) {
        const [x, z] = [points[i * 2 - 2]!, points[i * 2 - 1]!];
        points.push(...((i - 1) % 2 === 0 === alongZ ? [x, raw[i + 1]!] : [raw[i + 1]!, z]));
      }
    }
    out.push({ kind, from, to, width, wet, narrowed: (head & PlanWay.Narrowed) !== 0, points });
    k += 6 + size;
  }
  return out;
}

/** The ways of a plan by what they connect, for the next layout (`plannedWays`). */
export interface PlannedWays {
  /** Crossings by `crossingKey`, with the ID of the group they ran in. */
  crossings: Map<string, PlannedCrossing>;
  /** Roads abroad by `roadKey`. */
  roads: Map<string, PlannedWay>;
  /** The pass of each border crossing by its key (`CityPlan.passes`). */
  passes: Map<string, { side: "north" | "west"; centre: number }>;
  /** Each neighbour country by the key of every border crossing it holds (`CityPlan.countries`). */
  countries: Map<string, PlannedCountry>;
}

/** Key of a crossing of `PlannedWays`: IDs of the two cities, and whether it is a footbridge. */
export const crossingKey = (from: string, to: string, footbridge: boolean): string => `${from}\u0000${to}\u0000${footbridge ? "f" : ""}`;
/** Key of a road abroad of `PlannedWays`: ID of the city, key of its border crossing. */
export const roadKey = (from: string, gate: string): string => `${from}\u0000${gate}`;

/** The ways of the plan of an index by what they connect; read once per index. */
export function plannedWays(index: PlanIndex): PlannedWays {
  if (index.ways) return index.ways;
  const { plan } = index;
  const crossings = new Map<string, PlannedCrossing>();
  const roads = new Map<string, PlannedWay>();
  const passes = new Map<string, { side: "north" | "west"; centre: number }>();
  const countries = new Map<string, PlannedCountry>();
  const gates = Array.isArray(plan.gates) ? plan.gates : [];
  // Countries: side, start, n, then n indices into `gates`; a broken entry ends the list.
  const c = Array.isArray(plan.countries) ? plan.countries : [];
  for (let k = 0; k + 3 <= c.length; ) {
    const [side, start, n] = [c[k], c[k + 1], c[k + 2]];
    if ((side !== 0 && side !== 1) || typeof start !== "number" || !Number.isFinite(start) || !Number.isInteger(n) || n! < 1 || k + 3 + n! > c.length) break;
    const order = c.slice(k + 3, k + 3 + n!).map((g) => (Number.isInteger(g) && g >= 0 && g < gates.length ? gates[g] : undefined));
    if (!order.every((g): g is string => typeof g === "string")) break;
    const country: PlannedCountry = { side: side === 0 ? "north" : "west", start, order };
    for (const key of order) countries.set(key, country);
    k += 3 + n!;
  }
  if (Array.isArray(plan.passes) && plan.passes.length === 2 * gates.length) {
    gates.forEach((key, k) => {
      const [side, centre] = [plan.passes![k * 2], plan.passes![k * 2 + 1]];
      if (typeof key === "string" && (side === 0 || side === 1) && typeof centre === "number" && Number.isFinite(centre)) passes.set(key, { side: side === 0 ? "north" : "west", centre });
    });
  }
  const depthOf = (i: number): number => {
    let d = 0;
    for (let k = i; plan.parents[k]! >= 0 && d <= plan.ids.length; k = plan.parents[k]!) d++;
    return d;
  };
  for (const w of readWays(plan)) {
    const way: PlannedWay = { points: w.points, width: w.width, narrowed: w.narrowed, wet: w.wet };
    if (w.kind === PlanWay.Road) {
      roads.set(roadKey(plan.ids[w.from]!, plan.gates![w.to]!), way);
      continue;
    }
    // The group it ran in: the lowest one holding both cities, by the plan.
    let a = w.from;
    let b = w.to;
    let da = depthOf(a);
    let db = depthOf(b);
    for (; da > db; da--) a = plan.parents[a]!;
    for (; db > da; db--) b = plan.parents[b]!;
    while (a !== b && a >= 0 && b >= 0) {
      a = plan.parents[a]!;
      b = plan.parents[b]!;
    }
    if (a < 0 || a !== b) continue;
    crossings.set(crossingKey(plan.ids[w.from]!, plan.ids[w.to]!, w.kind === PlanWay.Footbridge), { ...way, group: plan.ids[a]! });
  }
  return (index.ways = { crossings, roads, passes, countries });
}

/** A plan prepared for lookups. */
export interface PlanIndex {
  plan: CityPlan;
  byId: Map<string, number>;
  /** Node index → offset of the field's x in `plan.fields`. */
  fieldAt: Map<number, number>;
  /** District node index → offsets of the x of its brownfields in `plan.vacant`. */
  vacantAt: Map<number, number[]>;
  /** District node index → offset of the x of its plaza in `plan.plazas`. */
  plazaAt: Map<number, number>;
  /** Node index → its margin, for nodes with one. */
  marginAt: Map<number, number>;
  /** Node index → the sides of its rim (`CityPlan.rims`), for nodes with one. */
  rimAt: Map<number, number>;
  /** Node index → the ring the layout followed (`CityPlan.rings`), for districts with one. */
  ringAt: Map<number, number>;
  /** Node index → its children; built on first use by `planChildren`. */
  children: Map<number, number[]> | null;
  /** The ways of the plan by what they connect; read on first use by `plannedWays`. */
  ways?: PlannedWays;
}

/**
 * Returns `null` for a missing plan, another schema or metric, or inconsistent arrays. `layoutCity` carries what a plan of
 * another schema or metric says beyond its lots (`outdatedPlan`, `carryArrangement`).
 */
export function indexPlan(plan: CityPlan | null | undefined): PlanIndex | null {
  if (!plan || plan.schema !== PLAN_SCHEMA || plan.metric !== LAYOUT_METRIC) return null;
  const n = plan.ids.length;
  if (plan.parents.length !== n || plan.rects.length !== n * 4 || plan.fields.length % 5 !== 0) return null;
  const byId = new Map<string, number>();
  for (let i = 0; i < n; i++) byId.set(plan.ids[i]!, i);
  const fieldAt = new Map<number, number>();
  for (let i = 0; i < plan.fields.length; i += 5) fieldAt.set(plan.fields[i]!, i + 1);
  const vacantAt = new Map<number, number[]>();
  // Brownfields are a later addition: a plan without them, or with a broken list, simply has none.
  const vacant = Array.isArray(plan.vacant) && plan.vacant.length % 4 === 0 ? plan.vacant : [];
  for (let i = 0; i < vacant.length; i += 4) {
    const list = vacantAt.get(vacant[i]!);
    if (list) list.push(i + 1);
    else vacantAt.set(vacant[i]!, [i + 1]);
  }
  const plazaAt = plazasOf(plan);
  const marginAt = new Map<number, number>();
  const margins = Array.isArray(plan.margins) && plan.margins.length % 2 === 0 ? plan.margins : [];
  for (let i = 0; i < margins.length; i += 2) {
    const m = margins[i + 1]!;
    if (Number.isInteger(m) && m > 0 && m < 1e4) marginAt.set(margins[i]!, m);
  }
  const ringAt = new Map<number, number>();
  const rings = Array.isArray(plan.rings) && plan.rings.length % 2 === 0 ? plan.rings : [];
  for (let i = 0; i < rings.length; i += 2) {
    const ring = rings[i + 1]!;
    if (ring === 0 || ring === 1 || ring === 2) ringAt.set(rings[i]!, ring);
  }
  return { plan, byId, fieldAt, vacantAt, plazaAt, marginAt, rimAt: rimsOf(plan), ringAt, children: null };
}

/** The plazas of a plan: district node index → offset of the x of its plaza in `plan.plazas`; a broken list has none. */
function plazasOf(plan: CityPlan): Map<number, number> {
  const plazaAt = new Map<number, number>();
  const plazas = Array.isArray(plan.plazas) && plan.plazas.length % 5 === 0 ? plan.plazas : [];
  for (let i = 0; i < plazas.length; i += 5) {
    const box = plazas.slice(i + 1, i + 5);
    if (Number.isInteger(plazas[i]) && box.every((v) => Number.isInteger(v) && v >= 0) && box[2]! > 0 && box[3]! > 0) plazaAt.set(plazas[i]!, i + 1);
  }
  return plazaAt;
}

/** The plaza of a district of the plan (`CityPlan.plazas`) relative to its building field, or null. */
function plazaIn(plan: CityPlan, district: number): PlanLot | null {
  const at = plazasOf(plan).get(district);
  if (at === undefined) return null;
  const p = plan.plazas!;
  return { x: p[at]!, z: p[at + 1]!, w: p[at + 2]!, d: p[at + 3]! };
}

/** The sides of the rims of a plan by node index; a broken list has none. */
function rimsOf(plan: CityPlan): Map<number, number> {
  const rimAt = new Map<number, number>();
  const rims = Array.isArray(plan.rims) && plan.rims.length % 2 === 0 ? plan.rims : [];
  for (let i = 0; i < rims.length; i += 2) {
    const sides = rims[i + 1]!;
    if (Number.isInteger(sides) && sides > 0 && sides < 16) rimAt.set(rims[i]!, sides);
  }
  return rimAt;
}

/** Children of a node of the plan, in the order of the plan. */
export function planChildren(index: PlanIndex, node: number): readonly number[] {
  if (!index.children) {
    index.children = new Map();
    const { parents } = index.plan;
    for (let i = 0; i < parents.length; i++) {
      const p = parents[i]!;
      if (p < 0) continue;
      const list = index.children.get(p);
      if (list) list.push(i);
      else index.children.set(p, [i]);
    }
  }
  return index.children.get(node) ?? [];
}

/** Index of the node with this ID if the plan has it under the given parent (`null` = the land), else -1. */
export function planNode(index: PlanIndex, id: string, parentId: string | null): number {
  const i = index.byId.get(id);
  if (i === undefined) return -1;
  const p = index.plan.parents[i]!;
  if (parentId === null) return p === -1 ? i : -1;
  return p >= 0 && index.plan.ids[p] === parentId ? i : -1;
}

/** Why two buildings cannot trade lots (`swapLots`). */
export type SwapRefusal = "unknown" | "same" | "not-buildings" | "other-district" | "other-footprint";

/**
 * Two buildings of the same district and the same footprint trade lots (the build mode): a new plan in which each
 * stands on the lot of the other, everything else as it was. The next layout with this plan shows the trade, and later
 * layouts keep it like any planned lot. A building is a node without children whose parent has a building field.
 * Returns the reason when they cannot: one is not in the plan, they are the same, not both buildings, in different
 * districts (that would move a class to another namespace), or of different footprints (the lots would not fit).
 */
export function swapLots(plan: CityPlan, a: string, b: string): CityPlan | SwapRefusal {
  const ia = plan.ids.indexOf(a);
  const ib = plan.ids.indexOf(b);
  if (ia < 0 || ib < 0) return "unknown";
  if (ia === ib) return "same";
  const pa = plan.parents[ia]!;
  const pb = plan.parents[ib]!;
  const hasField = (p: number): boolean => {
    for (let i = 0; i < plan.fields.length; i += 5) if (plan.fields[i] === p) return true;
    return false;
  };
  if (pa < 0 || pb < 0 || !hasField(pa) || !hasField(pb) || plan.parents.includes(ia) || plan.parents.includes(ib)) return "not-buildings";
  if (pa !== pb) return "other-district";
  const r = plan.rects;
  if (r[ia * 4 + 2] !== r[ib * 4 + 2] || r[ia * 4 + 3] !== r[ib * 4 + 3]) return "other-footprint";
  const rects = r.slice();
  rects[ia * 4] = r[ib * 4]!;
  rects[ia * 4 + 1] = r[ib * 4 + 1]!;
  rects[ib * 4] = r[ia * 4]!;
  rects[ib * 4 + 1] = r[ia * 4 + 1]!;
  return { ...plan, rects };
}

// --- moving a building to a free lot -----------------------------------------------------------------------------

/** Distance from the border of a group to its content, by the ID of the group (as `layoutCity` lays it out). */
function padOfNode(plan: CityPlan, i: number): number {
  const id = plan.ids[i]!;
  if (plan.parents[i]! < 0) return LAYOUT.landPad;
  if (id.startsWith("~r:")) return LAYOUT.regionPad;
  if (id.startsWith("~n:")) return LAYOUT.districtPad;
  return LAYOUT.cityPad;
}

/** A square in world metres: the lot of a building, a free lot, a building field. */
export interface PlanLot {
  x: number;
  z: number;
  w: number;
  d: number;
}

/**
 * World coordinates from a plan: the corner of each node in metres, as the city package has it (`lot`). The land
 * lies at the origin; a group lies inside the content area of its parent, a building inside the building field of its
 * district.
 */
class PlanWorld {
  private readonly at: Float64Array;
  private readonly known: Uint8Array;
  readonly fieldOf = new Map<number, number>();
  private readonly rimAt: Map<number, number>;

  constructor(readonly plan: CityPlan) {
    this.rimAt = rimsOf(plan);
    const n = plan.ids.length;
    this.at = new Float64Array(n * 2);
    this.known = new Uint8Array(n);
    for (let f = 0; f + 4 < plan.fields.length; f += 5) this.fieldOf.set(plan.fields[f]!, f + 1);
  }

  /** The corner of node `i` in world metres. */
  corner(i: number): { x: number; z: number } {
    const path: number[] = [];
    let k = i;
    while (k >= 0 && !this.known[k] && path.length <= this.plan.ids.length) {
      path.push(k);
      k = this.plan.parents[k]!;
    }
    for (let j = path.length - 1; j >= 0; j--) {
      const node = path[j]!;
      const p = this.plan.parents[node]!;
      if (p < 0) {
        this.at[node * 2] = 0;
        this.at[node * 2 + 1] = 0;
      } else {
        const r = this.plan.rects;
        const pad = padOfNode(this.plan, p);
        // The rim of a region or the land on its west and north sides moves its content.
        const sides = this.rimAt.get(p) ?? 0;
        const padX = pad + (sides & RimSide.West ? LAYOUT.rim : 0);
        const padZ = pad + (sides & RimSide.North ? LAYOUT.rim : 0);
        // A building stands on the field of its district; a group on the content area of its parent.
        const f = this.fieldOf.get(p);
        const isBuilding = f !== undefined && !this.plan.ids[node]!.startsWith("~");
        const fx = isBuilding ? this.plan.fields[f]! : 0;
        const fz = isBuilding ? this.plan.fields[f + 1]! : 0;
        this.at[node * 2] = this.at[p * 2]! + padX + fx + r[node * 4]!;
        this.at[node * 2 + 1] = this.at[p * 2 + 1]! + padZ + fz + r[node * 4 + 1]!;
      }
      this.known[node] = 1;
    }
    return { x: this.at[i * 2]!, z: this.at[i * 2 + 1]! };
  }

  /** The building field of district `i` in world metres, or null when it has none. */
  field(i: number): PlanLot | null {
    const f = this.fieldOf.get(i);
    if (f === undefined) return null;
    const c = this.corner(i);
    const pad = LAYOUT.districtPad;
    const fl = this.plan.fields;
    return { x: c.x + pad + fl[f]!, z: c.z + pad + fl[f + 1]!, w: fl[f + 2]!, d: fl[f + 3]! };
  }
}

/** Index of a building in the plan: a leaf with a non-derived ID whose parent has a building field; else -1. */
function buildingIndex(plan: CityPlan, world: PlanWorld, id: string): number {
  const i = plan.ids.indexOf(id);
  if (i < 0 || id.startsWith("~")) return -1;
  const p = plan.parents[i]!;
  if (p < 0 || !world.fieldOf.has(p) || plan.parents.includes(i)) return -1;
  return i;
}

/** The world lot of every building of a district in the plan, and its plan index. */
function buildingsOf(plan: CityPlan, district: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < plan.parents.length; i++) if (plan.parents[i] === district && !plan.ids[i]!.startsWith("~")) out.push(i);
  return out;
}

/** Why a building cannot move to a lot (`moveLot`). */
export type MoveRefusal = "unknown" | "not-buildings" | "same" | "outside" | "other-district" | "occupied";

/** A building moved (`plan`), or traded lots with the building of the same footprint that stood there (`swapped`). */
export interface MoveResult {
  plan: CityPlan;
  /** ID of the building it traded lots with; null for a move to free land. */
  swapped: string | null;
  /** Corners in world metres before and after (the building's own lot). */
  from: { x: number; z: number };
  to: { x: number; z: number };
}

/**
 * Moves a building to a lot of its district (the build mode): `x`, `z` are the corner of the new lot in world
 * metres, as in the city package (`lot`), rounded to whole metres. The footprint stays. The next layout with the new
 * plan keeps the lot like any planned lot.
 *
 * - The lot must lie inside the building field of the building's own district (`outside`); a lot whose middle lies in
 *   the field of another district is `other-district` (that moves a class to another namespace).
 * - When the middle of the lot falls on another building of the same footprint, the two trade lots (`swapLots`);
 *   another footprint there, a lot closer than the street between buildings (`streetBetween`, by both footprints) to any
 *   other building, or one whose yard reaches onto the plaza of the district (`plazas`), is `occupied`.
 * - A brownfield (`vacant`) the new lot covers is taken off the list; the old lot is plain free land, no brownfield
 *   (nothing was removed).
 */
export function moveLot(plan: CityPlan, id: string, x: number, z: number): MoveResult | MoveRefusal {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return "outside";
  const world = new PlanWorld(plan);
  if (plan.ids.indexOf(id) < 0) return "unknown";
  const i = buildingIndex(plan, world, id);
  if (i < 0) return "not-buildings";
  const district = plan.parents[i]!;
  const r = plan.rects;
  const s = r[i * 4 + 2]!;
  const depth = r[i * 4 + 3]!;
  const tx = Math.round(x);
  const tz = Math.round(z);
  const from = world.corner(i);
  if (tx === from.x && tz === from.z) return "same";
  const field = world.field(district)!;
  const cx = tx + s / 2;
  const cz = tz + depth / 2;
  const insideField = (f: PlanLot) => cx >= f.x && cx < f.x + f.w && cz >= f.z && cz < f.z + f.d;
  if (!insideField(field)) {
    for (const d of world.fieldOf.keys()) {
      if (d === district) continue;
      const f = world.field(d);
      if (f && insideField(f)) return "other-district";
    }
    return "outside";
  }
  const lx = tx - field.x;
  const lz = tz - field.z;
  if (lx < 0 || lz < 0 || lx + s > field.w || lz + depth > field.d) return "outside";
  const plaza = plazaIn(plan, district);
  if (plaza && lx - yardBefore(s) < plaza.x + plaza.w && plaza.x < lx + s + yardAfter(s) && lz - yardBefore(s) < plaza.z + plaza.d && plaza.z < lz + depth + yardAfter(s)) return "occupied";
  for (const j of buildingsOf(plan, district)) {
    if (j === i) continue;
    const jx = r[j * 4]!;
    const jz = r[j * 4 + 1]!;
    const jw = r[j * 4 + 2]!;
    const jd = r[j * 4 + 3]!;
    const mx = lx + s / 2;
    const mz = lz + depth / 2;
    if (mx >= jx && mx < jx + jw && mz >= jz && mz < jz + jd) {
      if (jw !== s || jd !== depth) return "occupied";
      const swapped = swapLots(plan, id, plan.ids[j]!);
      if (typeof swapped === "string") return "occupied";
      const to = world.corner(j);
      return { plan: swapped, swapped: plan.ids[j]!, from, to };
    }
    if (!keepsStreet(lx, lz, s, depth, jx, jz, jw, jd)) return "occupied";
  }
  const rects = r.slice();
  rects[i * 4] = lx;
  rects[i * 4 + 1] = lz;
  const out: CityPlan = { ...plan, rects };
  if (Array.isArray(plan.vacant) && plan.vacant.length % 4 === 0) {
    const vacant: number[] = [];
    for (let v = 0; v < plan.vacant.length; v += 4) {
      const [vd, vx, vz, vs] = [plan.vacant[v]!, plan.vacant[v + 1]!, plan.vacant[v + 2]!, plan.vacant[v + 3]!];
      if (vd === district && vx < lx + s && lx < vx + vs && vz < lz + depth && lz < vz + vs) continue;
      vacant.push(vd, vx, vz, vs);
    }
    if (vacant.length > 0) out.vacant = vacant;
    else delete out.vacant;
  }
  return { plan: out, swapped: null, from, to: { x: field.x + lx, z: field.z + lz } };
}

/** A lot a building could move to (`freeLots`), in world metres. */
export interface FreeLot extends PlanLot {
  /** It lies on a brownfield: a lot a removed type left behind. */
  brownfield: boolean;
}

/** What `freeLots` found for one building. */
export interface FreeLots {
  /** ID of the district (its building field is where the building may move). */
  district: string;
  /** The building field of the district in world metres. */
  field: PlanLot;
  /** The building's own lot. */
  lot: PlanLot;
  /** Free lots of the building's footprint, apart from each other, brownfields first, then the nearest. */
  lots: FreeLot[];
  /** More lots would fit than `max`. */
  more: boolean;
}

/**
 * The lots a building could move to with `moveLot`: squares of its footprint on the building field of its district
 * that keep the street between buildings to every other building and to each other (so the list never offers two lots
 * that cannot both be taken). Brownfields first, then free land by distance from the building; at most `max`. Null
 * when `id` is no building of the plan.
 *
 * Free lots exist where the plan keeps land: the building land of every district (15 to 25 % of its field),
 * brownfields, and the gaps the packing left. The city package carries only the brownfields (`brownfields`); the rest
 * of the field is known to the plan, so the server answers for it (`lots.free`).
 */
export function freeLots(plan: CityPlan, id: string, max = 200): FreeLots | null {
  const world = new PlanWorld(plan);
  const i = buildingIndex(plan, world, id);
  if (i < 0) return null;
  const district = plan.parents[i]!;
  const field = world.field(district)!;
  const r = plan.rects;
  const s = r[i * 4 + 2]!;
  const fw = Math.max(0, Math.floor(field.w));
  const fd = Math.max(0, Math.floor(field.d));
  const own = world.corner(i);
  const lot = { x: own.x, z: own.z, w: s, d: r[i * 4 + 3]! };
  const occupancy = fieldOccupancy(plan, district, fw, fd);
  const found: FreeLot[] = [];
  const take = (x: number, z: number, brownfield: boolean) => {
    occupancy.mark(x, z, s);
    found.push({ x: field.x + x, z: field.z + z, w: s, d: s, brownfield });
  };
  const vacant = Array.isArray(plan.vacant) && plan.vacant.length % 4 === 0 ? plan.vacant : [];
  const brownfields: { x: number; z: number; s: number }[] = [];
  for (let v = 0; v < vacant.length; v += 4) if (vacant[v] === district) brownfields.push({ x: vacant[v + 1]!, z: vacant[v + 2]!, s: vacant[v + 3]! });
  for (const b of brownfields) {
    // The corner of the brownfield, or the building centred on it when it is larger than the building.
    const x = Math.round(b.x + Math.max(0, (b.s - s) / 2));
    const z = Math.round(b.z + Math.max(0, (b.s - s) / 2));
    if (occupancy.isFree(x, z, s)) take(x, z, true);
  }
  const land: FreeLot[] = [];
  const ownX = lot.x - field.x;
  const ownZ = lot.z - field.z;
  for (let z = 0; z + s <= fd; z++) {
    for (let x = 0; x + s <= fw; x++) {
      if (!occupancy.isFree(x, z, s)) continue;
      occupancy.mark(x, z, s);
      land.push({ x, z, w: s, d: s, brownfield: false });
      x += s + streetOf(s) - 1;
    }
  }
  const dist = (l: FreeLot) => (l.x - ownX) ** 2 + (l.z - ownZ) ** 2;
  land.sort((a, b) => dist(a) - dist(b) || a.z - b.z || a.x - b.x);
  for (const l of land) found.push({ ...l, x: field.x + l.x, z: field.z + l.z });
  return { district: plan.ids[district]!, field, lot, lots: found.slice(0, max), more: found.length > max };
}

/**
 * The building field of a district (fw × fd) with the lots of its buildings and their yards taken, and its plaza. A lot
 * of an old or hand-made plan may lie off the whole metre or reach beyond the field: it takes every cell it touches,
 * clipped to the field, and the yard of its shorter side.
 */
function fieldOccupancy(plan: CityPlan, district: number, fw: number, fd: number): Occupancy {
  const occupancy = new Occupancy(fw, fd);
  const r = plan.rects;
  for (const j of buildingsOf(plan, district)) {
    const [x, z, w, d] = [r[j * 4]!, r[j * 4 + 1]!, r[j * 4 + 2]!, r[j * 4 + 3]!];
    const side = Math.min(w, d);
    occupancy.markRect(Math.floor(x) - yardBefore(side), Math.floor(z) - yardBefore(side), Math.ceil(x + w) + yardAfter(side), Math.ceil(z + d) + yardAfter(side));
  }
  const plaza = plazaIn(plan, district);
  if (plaza) occupancy.markRect(plaza.x, plaza.z, plaza.x + plaza.w, plaza.z + plaza.d);
  return occupancy;
}

/** The building side of a node of the plan (its width), or null when `id` is no building of the plan. */
export function planBuildingSide(plan: CityPlan, id: string): number | null {
  const i = buildingIndex(plan, new PlanWorld(plan), id);
  return i < 0 ? null : plan.rects[i * 4 + 2]!;
}

/**
 * Free lots in district `district` (a district ID of the plan, `~n:<project>|<namespace>`) for buildings of the given
 * sides, one after the other, each kept free for the next (proposals): where a moved type or the parts of a split
 * type would stand, so the view can show a ghost there. Brownfields of the district first, then free land of its
 * building field in reading order (rows from the north-west), both with the street between buildings; this is not where
 * the next layout will put it, only a place that is free now. An entry is null when no lot of that side is free. Null
 * when the plan has no district of that ID with a building field (a namespace that does not exist yet). Pure.
 */
export function freeLotsIn(plan: CityPlan, district: string, sides: readonly number[]): (PlanLot | null)[] | null {
  const d = plan.ids.indexOf(district);
  if (d < 0 || !district.startsWith("~n:")) return null;
  const world = new PlanWorld(plan);
  const field = world.field(d);
  if (!field) return null;
  const fw = Math.max(0, Math.floor(field.w));
  const fd = Math.max(0, Math.floor(field.d));
  const occupancy = fieldOccupancy(plan, d, fw, fd);
  const vacant = Array.isArray(plan.vacant) && plan.vacant.length % 4 === 0 ? plan.vacant : [];
  const brownfields: { x: number; z: number; s: number }[] = [];
  for (let v = 0; v < vacant.length; v += 4) if (vacant[v] === d) brownfields.push({ x: vacant[v + 1]!, z: vacant[v + 2]!, s: vacant[v + 3]! });
  return sides.map((side) => {
    const s = Math.max(1, Math.round(side));
    const take = (x: number, z: number): PlanLot => {
      occupancy.mark(x, z, s);
      return { x: field.x + x, z: field.z + z, w: s, d: s };
    };
    for (const b of brownfields) {
      const x = Math.round(b.x + Math.max(0, (b.s - s) / 2));
      const z = Math.round(b.z + Math.max(0, (b.s - s) / 2));
      if (x >= 0 && z >= 0 && x + s <= fw && z + s <= fd && occupancy.isFree(x, z, s)) return take(x, z);
    }
    for (let z = 0; z + s <= fd; z++) for (let x = 0; x + s <= fw; x++) if (occupancy.isFree(x, z, s)) return take(x, z);
    return null;
  });
}

/** What `followPlan` needs of a comparison of two models; `comparisonIndex` (`compare.ts`) gives it. */
export interface PlanSuccession {
  /** New ID of an old type; undefined when it is gone; the ID itself when it stayed or is not known. */
  afterOf(id: string): string | undefined;
  /**
   * New ID of a district (`~n:…`), a city (project) or a region (`~r:…`) of the old model; the ID itself when it stayed
   * or is not known. Optional: without it every group keeps its ID.
   */
  groupAfterOf?(id: string): string;
}

/**
 * The plan of the old model in the IDs of the new one: every building whose type the comparison of the two models
 * matched to a type of another ID takes that ID, so the next layout keeps its lot. A renamed type stays where it was;
 * one that moved to another district is no longer under its old parent, so the layout gives it a new lot there and
 * leaves the old one as a brownfield. Buildings whose type is gone keep their entry.
 *
 * Groups follow too when the succession knows them (`groupAfterOf`): a district whose namespace was renamed and a city
 * whose project was renamed take the new ID, so they keep their lot and their buildings keep theirs; so does a region
 * whose solution folder was renamed, with its margin and its rim (`margins`, `rims`, `rings` and `plazas` go by node, not by ID). The land keeps its entry. A
 * building is a node below a district (`~n:…`) whose ID is not derived; every other node is a group.
 *
 * Where an ID would be there twice, the node that followed wins. An entry already under that ID (its type is gone, or
 * the plan is older than the old model) is taken out: a building's lot is listed as a brownfield (`vacant`), a group
 * goes with everything inside it (nothing in it would be found under its parent any more). A type that took over the
 * ID of a renamed one (`reusesId`), and a district under the old key of a renamed one, find no entry under it any more
 * and get a new lot.
 *
 * Returns the plan passed in when no ID changes, else a new plan; the plan passed in stays as it is.
 */
export function followPlan(plan: CityPlan, succession: PlanSuccession): CityPlan {
  const n = plan.ids.length;
  const next = plan.ids.slice();
  const followed = new Uint8Array(n);
  const parentOf = new Uint8Array(n);
  for (const p of plan.parents) if (p >= 0) parentOf[p] = 1;
  let changed = 0;
  for (let i = 0; i < n; i++) {
    const p = plan.parents[i]!;
    if (p < 0) continue;
    const id = plan.ids[i]!;
    const group = id.startsWith("~") || !plan.ids[p]!.startsWith("~n:");
    const after = group ? (succession.groupAfterOf ? succession.groupAfterOf(id) : id) : succession.afterOf(id);
    if (after === undefined || after === id) continue;
    next[i] = after;
    followed[i] = 1;
    changed++;
  }
  if (changed === 0) return plan;

  // Each ID once: nodes that followed first (in plan order), then the entries that kept their ID.
  const owner = new Map<string, number>();
  for (let i = 0; i < n; i++) if (followed[i] && !owner.has(next[i]!)) owner.set(next[i]!, i);
  for (let i = 0; i < n; i++) if (!followed[i] && !owner.has(next[i]!)) owner.set(next[i]!, i);
  /** 1 = gives way, 2 = inside a group that gave way (no brownfield for it). */
  const drop = new Uint8Array(n);
  let dropped = 0;
  for (let i = 0; i < n; i++) {
    if (owner.get(next[i]!) !== i) {
      drop[i] = 1;
      dropped++;
    }
  }
  if (dropped === 0) return { ...plan, ids: next };
  // Inside a group that gave way: walk up once per node, remembering the answer for every node passed.
  const gone = new Int8Array(n).fill(-1);
  const insideGone = (start: number): boolean => {
    const path: number[] = [];
    let k = start;
    let result = false;
    while (k >= 0 && path.length <= n) {
      if (gone[k]! >= 0) {
        result = gone[k] === 1;
        break;
      }
      if (drop[k] === 1 && parentOf[k]) {
        result = true;
        break;
      }
      path.push(k);
      k = plan.parents[k]!;
    }
    for (const j of path) gone[j] = result ? 1 : 0;
    return result;
  };
  for (let i = 0; i < n; i++) {
    const p = plan.parents[i]!;
    if (!drop[i] && p >= 0 && insideGone(p)) {
      drop[i] = 2;
      dropped++;
    }
  }

  const index = new Int32Array(n).fill(-1);
  let k = 0;
  for (let i = 0; i < n; i++) if (!drop[i]) index[i] = k++;
  const ids: string[] = [];
  const parents: number[] = [];
  const rects: number[] = [];
  for (let i = 0; i < n; i++) {
    if (drop[i]) continue;
    ids.push(next[i]!);
    const p = plan.parents[i]!;
    parents.push(p < 0 ? -1 : index[p]!);
    rects.push(plan.rects[i * 4]!, plan.rects[i * 4 + 1]!, plan.rects[i * 4 + 2]!, plan.rects[i * 4 + 3]!);
  }
  const fields: number[] = [];
  const withField = new Set<number>();
  for (let f = 0; f < plan.fields.length; f += 5) {
    const node = index[plan.fields[f]!]!;
    if (node < 0) continue;
    withField.add(plan.fields[f]!);
    fields.push(node, plan.fields[f + 1]!, plan.fields[f + 2]!, plan.fields[f + 3]!, plan.fields[f + 4]!);
  }
  const vacant: number[] = [];
  const known = Array.isArray(plan.vacant) && plan.vacant.length % 4 === 0 ? plan.vacant : [];
  for (let v = 0; v < known.length; v += 4) {
    const node = index[known[v]!]!;
    if (node >= 0) vacant.push(node, known[v + 1]!, known[v + 2]!, known[v + 3]!);
  }
  // The lot of a building taken out is a brownfield of its district, as if its type were gone.
  for (let i = 0; i < n; i++) {
    const p = plan.parents[i]!;
    if (drop[i] !== 1 || parentOf[i] || p < 0 || !withField.has(p)) continue;
    vacant.push(index[p]!, plan.rects[i * 4]!, plan.rects[i * 4 + 1]!, Math.min(plan.rects[i * 4 + 2]!, plan.rects[i * 4 + 3]!));
  }
  const out: CityPlan = { schema: plan.schema, metric: plan.metric, ids, parents, rects, fields };
  if (vacant.length > 0) out.vacant = vacant;
  const plazas: number[] = [];
  for (const [district, at] of plazasOf(plan)) {
    const node = index[district] ?? -1;
    if (node >= 0) plazas.push(node, ...plan.plazas!.slice(at, at + 4));
  }
  if (plazas.length > 0) out.plazas = plazas;
  if (Array.isArray(plan.margins) && plan.margins.length % 2 === 0) {
    const margins: number[] = [];
    for (let m = 0; m < plan.margins.length; m += 2) {
      const node = index[plan.margins[m]!]!;
      if (node >= 0) margins.push(node, plan.margins[m + 1]!);
    }
    if (margins.length > 0) out.margins = margins;
  }
  if (Array.isArray(plan.rims) && plan.rims.length % 2 === 0) {
    const rims: number[] = [];
    for (let m = 0; m < plan.rims.length; m += 2) {
      const node = index[plan.rims[m]!]!;
      if (node >= 0) rims.push(node, plan.rims[m + 1]!);
    }
    if (rims.length > 0) out.rims = rims;
  }
  if (Array.isArray(plan.rings) && plan.rings.length % 2 === 0) {
    const rings: number[] = [];
    for (let m = 0; m < plan.rings.length; m += 2) {
      const node = index[plan.rings[m]!]!;
      if (node >= 0) rings.push(node, plan.rings[m + 1]!);
    }
    if (rings.length > 0) out.rings = rings;
  }
  // The ways go by node too; a way to a city taken out goes with it.
  const ways: PlanWayEntry[] = [];
  for (const w of readWays(plan)) {
    const from = index[w.from]!;
    const to = w.kind === PlanWay.Road ? w.to : index[w.to]!;
    if (from >= 0 && to >= 0) ways.push({ ...w, from, to });
  }
  if (ways.length > 0) out.ways = writeWays(ways);
  // Border crossings and their passes go by key.
  if (Array.isArray(plan.gates)) out.gates = plan.gates;
  if (Array.isArray(plan.passes)) out.passes = plan.passes;
  if (Array.isArray(plan.countries)) out.countries = plan.countries;
  return out;
}
