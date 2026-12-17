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
 *
 * The parts: `layout-common.ts` (options, report, shared helpers), `layout-pass.ts` (one layout, bottom-up then
 * top-down), `layout-state.ts` (the arrays and the plan readers of a pass, margins), `layout-costs.ts` (what a growth
 * moves, by the plan), `layout-reconcile.ts` and `layout-arrange.ts` (the children of a group),
 * `layout-field.ts` and `layout-make-room.ts` (the buildings of a district), `layout-emit.ts` (the city package and
 * the plan) and `layout-ways.ts` (belts, crossings and the land abroad).
 */

import { NodeKind, type CityPackage, type CitySource } from "../city.js";
import { deriveModel, sizeClassOf, type Derived } from "../derive.js";
import { MODEL_SCHEMA, type Model, type Project } from "../model.js";
import { normalizeModel, ProjectFlag, TypeFlag } from "../normalize.js";
import { compareStrings } from "../text.js";
import { rimsWanted } from "./landscape.js";
import { indexPlan, plannedWays, planNode } from "./plan.js";
import { carryArrangement, outdatedPlan } from "./plan-carry.js";
import type { LayoutOptions, LayoutResult } from "./layout-common.js";
import { layoutPass } from "./layout-pass.js";

export { plazaSide, type LayoutOptions, type LayoutReport, type LayoutResult } from "./layout-common.js";
export { CITY_LINKS_MAX, MINOR_CROSSINGS_MAX } from "./layout-ways.js";

/**
 * Lays out the city for a derived model. A plan made under other rules (another `metric` or schema, `outdatedPlan`)
 * cannot be followed: the city is laid out anew, and then once more with the buildings arranged in their districts as
 * the old plan had them (`carryArrangement`), so what was moved by hand stays among its neighbours. `report.outdated`
 * says so.
 */
export function layoutCity(derived: Derived, options: LayoutOptions = {}): LayoutResult {
  const old = outdatedPlan(options.plan);
  if (!old) return layout(derived, options, "full");
  const fresh = layout(derived, { ...options, plan: null }, "full");
  const carried = carryArrangement(fresh.plan, old, options.zoning);
  const result = carried.moved > 0 ? layout(derived, { ...options, plan: carried.plan }, "full") : fresh;
  result.report.outdated = { schema: old.schema, metric: old.metric, buildings: carried.buildings, moved: carried.moved };
  return result;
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

/** At most this many layouts more, each with the sides of the rims its ways asked for (`rimsWanted`). */
const RIM_ROUNDS = 3;

/**
 * The layout with its rims (`LAYOUT.rim`): the sides the plan knows, then, as long as the ways of a full layout run along
 * a river at a side without one, once more with that side added. Rims are only added, never taken away, so the rounds
 * end; and a layout with its own plan finds all its sides in the plan and needs no second round.
 */
function layout(whole: Derived, options: LayoutOptions, stage: CityPackage["stage"]): LayoutResult {
  const derived = foldedView(whole, options);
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

/**
 * The derived model as a folding layout sees it (`LayoutOptions.fold`, `fold.ts`): the districts list only the types
 * that stay buildings, and a host's footprint counts each type folded into it as one member more (as a storey of its
 * file). A type folds only into a host of its own district. Without the option, or with nothing to fold, the derived
 * model itself.
 */
export function foldedView(derived: Derived, options: Pick<LayoutOptions, "fold">): Derived {
  if (!options.fold) return derived;
  const { model, hierarchy: h } = derived;
  const { types } = model;
  const tc = types.count;
  let into: Int32Array | null = null;
  const extra = new Map<number, number>();
  for (let t = 0; t < tc; t++) {
    const host = types.foldHost[t]!;
    if (host < 0 || h.typeGroup[t]! < 0 || h.typeGroup[t] !== h.typeGroup[host]) continue;
    (into ??= new Int32Array(tc).fill(-1))[t] = host;
    extra.set(host, (extra.get(host) ?? 0) + 1);
  }
  if (into === null) return derived;
  const folded = into;
  const lists = h.types.map((list) => (list.some((t) => folded[t]! >= 0) ? list.filter((t) => folded[t]! < 0) : list));
  const sizeClass = derived.sizeClass.slice();
  for (const [host, n] of extra) sizeClass[host] = sizeClassOf(types.members[host]! + n);
  const { landmarks, isLandmark } = landmarksAtHosts(derived, folded);
  return { ...derived, hierarchy: { ...h, types: lists }, sizeClass, folded, landmarks, isLandmark };
}

/**
 * The landmarks of the folded city, as many as the land has without folding: the most central buildings, a host as
 * central as the most central of itself and the types folded into it. So a folded landmark hands its mark to its host,
 * and where several fall into one building, the next most central buildings take the places left. A building is a
 * candidate as a type is (`derive.ts`): not in a test project, not generated, not nested, used from outside itself.
 */
function landmarksAtHosts(derived: Derived, folded: Int32Array): Pick<Derived, "landmarks" | "isLandmark"> {
  const { model, centrality, inStart, inEdge } = derived;
  const { types, projects, edges, strings } = model;
  const tc = types.count;
  const buildingOf = (t: number) => (folded[t]! >= 0 ? folded[t]! : t);
  const inTest = (t: number) => (projects.flags[types.project[t]!]! & ProjectFlag.Test) !== 0;
  const score = new Float64Array(tc).fill(-1);
  const used = new Uint8Array(tc);
  for (let t = 0; t < tc; t++) {
    if (inTest(t)) continue;
    const b = buildingOf(t);
    if (centrality[t]! > score[b]!) score[b] = centrality[t]!;
    for (let i = inStart[t]!, end = inStart[t + 1]!; i < end; i++) {
      const source = edges.from[inEdge[i]!]!;
      if (!inTest(source) && buildingOf(source) !== b) used[b] = 1;
    }
  }
  const candidates: number[] = [];
  for (let t = 0; t < tc; t++) {
    if (folded[t]! >= 0 || inTest(t) || types.flags[t]! & TypeFlag.Generated || types.outer[t]! >= 0 || !used[t]) continue;
    candidates.push(t);
  }
  candidates.sort((a, b) => score[b]! - score[a]! || compareStrings(strings[types.id[a]!]!, strings[types.id[b]!]!));
  const landmarks = Uint32Array.from(candidates.slice(0, derived.landmarks.length));
  const isLandmark = new Uint8Array(tc);
  for (const t of landmarks) isLandmark[t] = 1;
  return { landmarks, isLandmark };
}
