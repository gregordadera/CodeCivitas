/**
 * What every part of the layout shares: the options and the report, the item a group places, the pads and streets
 * of a group, and the cost of lots that move.
 */

import { NodeKind, type CityPackage } from "../city.js";
import type { AbroadInput } from "../abroad.js";
import type { LayoutZoning } from "../zoning.js";
import type { Box } from "./pack.js";
import { LAYOUT } from "./params.js";
import type { CityPlan } from "./plan.js";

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
  /**
   * Fold pure data types into the building of their file (`fold.ts`, `konzept/19`): they get no building, the city
   * package names them in `folded`. Without such types (every C# model) the city is the same as without the option,
   * byte for byte. Default `false`.
   */
  fold?: boolean;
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
  /**
   * The plan given was made under other rules (another `metric` or schema, `outdatedPlan`), so the city was laid out
   * anew, its buildings arranged in their districts as in that plan (`carryArrangement`): its schema and metric, the
   * buildings found in the same district again and how many of them stand elsewhere than a fresh layout puts them.
   * With `moved` above 0 the city is the layout with the carried plan (`planUsed`). Absent for any other plan.
   */
  outdated?: { schema: string; metric: string; buildings: number; moved: number };
}

export interface LayoutResult {
  city: CityPackage;
  /** Plan of this city; pass it to the next layout of the same solution. */
  plan: CityPlan;
  report: LayoutReport;
}

export interface Item extends Box {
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

export function padOf(kind: number): number {
  return kind === NodeKind.Land ? LAYOUT.landPad : kind === NodeKind.Region ? LAYOUT.regionPad : kind === NodeKind.City ? LAYOUT.cityPad : LAYOUT.districtPad;
}

/** Width of the streets between the children of a group of this kind. */
export function gapOf(kind: number): number {
  return kind === NodeKind.Land ? LAYOUT.landGap : kind === NodeKind.Region ? LAYOUT.regionGap : kind === NodeKind.City ? LAYOUT.cityGap : LAYOUT.districtGap;
}

export function isWhole(...values: number[]): boolean {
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

/**
 * Metres a lot may move for the cost of one more lot that moves. Where the layout chooses with a plan
 * how to make room (free land, a strip, a push, buildings that make room, growth to the east or north), a lot that moves
 * d metres costs 1 + d / MOVE_METRES (`moveCost`), so three buildings that move a few metres are cheaper than a region
 * that jumps hundreds of metres, even if the region holds fewer lots: a city stays where its user knows it. Measured
 * against 100 and 200 on 1,536 hard changes: 150 ends every jump over 100 m that 100 ends, and moves fewer lots.
 */
const MOVE_METRES = 150;

/** The cost of `lots` lots that move `metres` each (`MOVE_METRES`). */
export const moveCost = (lots: number, metres: number): number => lots * (1 + metres / MOVE_METRES);

/** Where a strip in the south of a group of content width `width` starts for a lot of width `w` at `x`: below it. */
export const stripAt = (x: number, w: number, width: number): number => Math.max(0, Math.min(x, width - w));
