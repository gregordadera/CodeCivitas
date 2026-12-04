/**
 * Brownfields built on, for the city chronicle: which new buildings stand on a brownfield the
 * city had at the user's last visit.
 *
 * Whether a new building takes a brownfield is decided by the layout (the same footprint, the search for free land near
 * its neighbour), not by the model, so the chronicle reads it from the city plan (`layout/plan.ts`), never guesses it
 * from the comparison of the models. The print of a visit keeps, beside the model, the part of the plan it needs
 * (`PrintLots`): the districts that had brownfields, each with its brownfields and the lots of the buildings nearest to
 * them (at most `PRINT_LOTS_PER_DISTRICT`, so the print grows by little however many brownfields the city has). The
 * next visit compares that with the plan of the city shown then:
 *
 * - The district must have been carried forward, not laid out anew. The lots of its buildings that stayed tell it: the
 *   layout keeps them where they were, or moves them all alike when the building field grew to the north
 *   (`northward`), so most of them (`CARRIED_SHARE`) must have moved by one and the same step, and every old brownfield,
 *   moved by that step, must still be listed or have something standing on it. A district laid out anew (or surveyed
 *   anew, or under another metric) says nothing.
 * - A new building is one whose type the district did not have at the last visit (the comparison of the models says
 *   it): a new type, or one that moved here from another district. One whose lot, moved back by that step, covers an
 *   old brownfield stands on it.
 *
 * A print without `lots` (made by an older version, or without the plan) and a chronicle without the plan of now
 * say nothing about brownfields built on.
 *
 * Pure logic, no DOM and no Node.
 */

import type { CityPlan } from "./layout/plan.js";

/**
 * A district of the plan with brownfields, in the print: its ID (`~n:<project>|<namespace>`), its brownfields (three
 * numbers each: x, z and side relative to its building field, as `CityPlan.vacant`) and the lots of its buildings (four
 * numbers each: the row of the type in `ModelPrint.types`, then x, z and side relative to the building field).
 */
export type PrintDistrictLots = [district: string, vacant: number[], lots: number[]];

/** The part of the city plan the chronicle keeps with a print: the districts with brownfields (`PrintDistrictLots`). */
export interface PrintLots {
  /** `CityPlan.metric` of the plan: lots of a plan made under another metric are not compared. */
  metric: string;
  districts: PrintDistrictLots[];
}

/** A new building on a brownfield of the last visit. */
export interface BuiltLot {
  /** ID of its type in the new model. */
  id: string;
  /** Its district in the plan of now. */
  district: string;
  /** Its type moved here from another district (else it is new). */
  moved: boolean;
}

/** Of the buildings that stayed in a district, at least this share must have moved by one and the same step. */
export const CARRIED_SHARE = 0.75;

/** The print keeps the lots of at most this many buildings per district with brownfields: those nearest to them. */
export const PRINT_LOTS_PER_DISTRICT = 24;

/** Largest coordinate a print may hold for a lot (metres). */
const COORD_MAX = 1e7;

/** Whether the arrays of a plan agree with each other (a plan from a file is checked by its reader; this guards the rest). */
function planHolds(plan: CityPlan): boolean {
  const n = plan.ids.length;
  return Array.isArray(plan.parents) && plan.parents.length === n && Array.isArray(plan.rects) && plan.rects.length === n * 4;
}

/** The brownfields of a plan by the index of their district: offsets of their x in `plan.vacant`. */
function vacantByDistrict(plan: CityPlan): Map<number, number[]> {
  const out = new Map<number, number[]>();
  const vacant = Array.isArray(plan.vacant) && plan.vacant.length % 4 === 0 ? plan.vacant : [];
  for (let v = 0; v < vacant.length; v += 4) {
    const list = out.get(vacant[v]!);
    if (list) list.push(v + 1);
    else out.set(vacant[v]!, [v + 1]);
  }
  return out;
}

/** Whether node `i` of the plan is a building: not a group (`~…`) and below a district. */
const isBuilding = (plan: CityPlan, i: number): boolean => {
  const p = plan.parents[i]!;
  return p >= 0 && !plan.ids[i]!.startsWith("~") && plan.ids[p]!.startsWith("~n:");
};

/**
 * The lots the print keeps (`PrintLots`): the districts of the plan with brownfields, with their brownfields and the lots
 * of the buildings nearest to them (at most `PRINT_LOTS_PER_DISTRICT`, nearest first) by row of the print (`rowOf`; a
 * building whose type the print lacks is left out). Null for a plan whose arrays do not agree.
 */
export function printLotsOf(plan: CityPlan, rowOf: (id: string) => number | undefined): PrintLots | null {
  if (!planHolds(plan)) return null;
  const vacant = vacantByDistrict(plan);
  const at = new Map<number, PrintDistrictLots>();
  const districts: PrintDistrictLots[] = [];
  for (const [node, offsets] of [...vacant].sort((x, y) => x[0] - y[0])) {
    const id = plan.ids[node];
    if (id === undefined || !id.startsWith("~n:")) continue;
    const list: number[] = [];
    for (const o of offsets) list.push(plan.vacant![o]!, plan.vacant![o + 1]!, plan.vacant![o + 2]!);
    const entry: PrintDistrictLots = [id, list, []];
    at.set(node, entry);
    districts.push(entry);
  }
  if (districts.length > 0) {
    // Per district its buildings with the distance of their centre from the nearest brownfield's centre.
    const near = new Map<PrintDistrictLots, { d: number; lot: number[] }[]>();
    for (let i = 0; i < plan.ids.length; i++) {
      const entry = at.get(plan.parents[i]!);
      if (!entry || !isBuilding(plan, i)) continue;
      const row = rowOf(plan.ids[i]!);
      if (row === undefined) continue;
      const [x, z, w, d] = [plan.rects[i * 4]!, plan.rects[i * 4 + 1]!, plan.rects[i * 4 + 2]!, plan.rects[i * 4 + 3]!];
      let best = Infinity;
      const v = entry[1];
      for (let k = 0; k < v.length; k += 3) best = Math.min(best, Math.hypot(x + w / 2 - v[k]! - v[k + 2]! / 2, z + d / 2 - v[k + 1]! - v[k + 2]! / 2));
      const list = near.get(entry) ?? near.set(entry, []).get(entry)!;
      list.push({ d: best, lot: [row, x, z, Math.min(w, d)] });
    }
    for (const [entry, list] of near) {
      // Stable: equally near ones in the order of the plan.
      list.sort((a, b) => a.d - b.d);
      for (const x of list.slice(0, PRINT_LOTS_PER_DISTRICT)) entry[2].push(...x.lot);
    }
  }
  return { metric: plan.metric, districts };
}

const isCoord = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= COORD_MAX;

/** Checks the lots of a print from outside; `rows` is the number of types of the print. */
export function checkPrintLots(raw: unknown, rows: number, maxText: number): raw is PrintLots {
  if (!raw || typeof raw !== "object") return false;
  const l = raw as Record<string, unknown>;
  if (typeof l.metric !== "string" || l.metric.length > maxText || !Array.isArray(l.districts) || l.districts.length > rows + 1) return false;
  let lots = 0;
  for (const d of l.districts as unknown[]) {
    if (!Array.isArray(d) || d.length !== 3) return false;
    const [id, vacant, list] = d as unknown[];
    if (typeof id !== "string" || !id.startsWith("~n:") || id.length > maxText) return false;
    if (!Array.isArray(vacant) || vacant.length % 3 !== 0 || !vacant.every(isCoord)) return false;
    if (!Array.isArray(list) || list.length % 4 !== 0) return false;
    lots += list.length / 4;
    if (lots > rows) return false;
    for (let k = 0; k < list.length; k += 4) {
      const row = list[k];
      if (typeof row !== "number" || !Number.isInteger(row) || row < 0 || row >= rows) return false;
      if (!isCoord(list[k + 1]) || !isCoord(list[k + 2]) || !isCoord(list[k + 3])) return false;
    }
  }
  return true;
}

/** What `builtOnBrownfields` needs: the lots of the last visit, the plan of now and the comparison between them. */
export interface BuiltOnInput {
  before: PrintLots;
  /** The ID of the type of a row of the print of the last visit. */
  beforeId: (row: number) => string | undefined;
  /** The city plan of the city shown now. */
  plan: CityPlan;
  /** New ID of an old type (undefined when it went), old ID of a new type (undefined when it is new): `comparisonIndex`. */
  afterOf: (id: string) => string | undefined;
  beforeOf: (id: string) => string | undefined;
  /** New ID of an old district (the ID itself when it stayed). */
  groupAfterOf: (id: string) => string;
  /** The district (`~n:<project>|<namespace>`) an old type stood in at the last visit. */
  beforeDistrict: (beforeId: string) => string | undefined;
}

/** A box: x, z, width, depth. */
type Box = [number, number, number, number];

const overlaps = (a: Box, b: Box): boolean => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

/**
 * The new buildings that stand on a brownfield of the last visit, in the order of the plan (see the head of this file).
 * Null when the lots cannot be compared at all (another metric, a plan whose arrays do not agree); an empty list when
 * none does.
 */
export function builtOnBrownfields(input: BuiltOnInput): BuiltLot[] | null {
  const { before, plan } = input;
  if (before.metric !== plan.metric || !planHolds(plan)) return null;
  // The districts of now the brownfields of the last visit lie in.
  const wanted = new Map<string, PrintDistrictLots[]>();
  for (const d of before.districts) {
    if (d[1].length === 0) continue;
    const key = input.groupAfterOf(d[0]);
    const list = wanted.get(key);
    if (list) list.push(d);
    else wanted.set(key, [d]);
  }
  if (wanted.size === 0) return [];
  const n = plan.ids.length;
  const nodeOf = new Map<string, number>();
  for (let i = 0; i < n; i++) if (wanted.has(plan.ids[i]!) && plan.parents[i]! >= 0) nodeOf.set(plan.ids[i]!, i);
  if (nodeOf.size === 0) return [];
  // The buildings of those districts: node by ID, per district.
  const nodes = new Set(nodeOf.values());
  const buildings = new Map<number, Map<string, number>>();
  for (let i = 0; i < n; i++) {
    const p = plan.parents[i]!;
    if (!nodes.has(p) || !isBuilding(plan, i)) continue;
    const list = buildings.get(p) ?? buildings.set(p, new Map()).get(p)!;
    list.set(plan.ids[i]!, i);
  }
  const vacant = vacantByDistrict(plan);
  const plazas = plazaBoxes(plan, nodes);
  const box = (i: number): Box => [plan.rects[i * 4]!, plan.rects[i * 4 + 1]!, plan.rects[i * 4 + 2]!, plan.rects[i * 4 + 3]!];

  const out: BuiltLot[] = [];
  const said = new Set<string>();
  for (const [key, olds] of wanted) {
    const node = nodeOf.get(key);
    if (node === undefined) continue;
    const here = buildings.get(node) ?? new Map<string, number>();
    for (const [oldKey, oldVacant, oldLots] of olds) {
      const step = carriedStep(oldLots, here, input, box);
      if (!step) continue;
      const [dx, dz] = step;
      const fields: Box[] = [];
      for (let k = 0; k < oldVacant.length; k += 3) fields.push([oldVacant[k]! + dx, oldVacant[k + 1]! + dz, oldVacant[k + 2]!, oldVacant[k + 2]!]);
      // Every brownfield of the last visit is still one, or something stands on it: else the district was laid anew.
      const listed = (vacant.get(node) ?? []).map((o): Box => [plan.vacant![o]!, plan.vacant![o + 1]!, plan.vacant![o + 2]!, plan.vacant![o + 2]!]);
      const plaza = plazas.get(node);
      const holds = fields.every((f) => listed.some((v) => v[0] === f[0] && v[1] === f[1] && v[2] === f[2]) || (plaza !== undefined && overlaps(plaza, f)) || [...here.values()].some((i) => overlaps(box(i), f)));
      if (!holds) continue;
      for (const [id, i] of here) {
        if (said.has(id)) continue;
        // A building whose type stood in this district at the last visit is not new.
        const from = input.beforeOf(id);
        if (from !== undefined && input.beforeDistrict(from) === oldKey) continue;
        const lot = box(i);
        if (!fields.some((f) => overlaps(lot, f))) continue;
        said.add(id);
        out.push({ id, district: key, moved: from !== undefined });
      }
    }
  }
  return out;
}

/**
 * The step by which a district was carried forward: the move shared by most buildings that stayed in it (the field
 * grew to the north: all of them by as much), when at least `CARRIED_SHARE` of them share it. Null when none stayed or
 * they moved each its own way (laid out anew).
 */
function carriedStep(oldLots: readonly number[], here: ReadonlyMap<string, number>, input: BuiltOnInput, box: (i: number) => Box): [number, number] | null {
  const steps = new Map<string, number>();
  let stayed = 0;
  for (let k = 0; k < oldLots.length; k += 4) {
    const id = input.beforeId(oldLots[k]!);
    const now = id === undefined ? undefined : input.afterOf(id);
    const i = now === undefined ? undefined : here.get(now);
    if (i === undefined) continue;
    const b = box(i);
    const step = `${b[0] - oldLots[k + 1]!},${b[1] - oldLots[k + 2]!}`;
    steps.set(step, (steps.get(step) ?? 0) + 1);
    stayed++;
  }
  if (stayed === 0) return null;
  let best = "";
  let most = 0;
  for (const [step, count] of steps) {
    if (count > most) {
      best = step;
      most = count;
    }
  }
  if (most < stayed * CARRIED_SHARE) return null;
  const [dx, dz] = best.split(",").map(Number) as [number, number];
  return [dx, dz];
}

/** The plazas of the districts asked for (`CityPlan.plazas`), relative to their building fields. */
function plazaBoxes(plan: CityPlan, nodes: ReadonlySet<number>): Map<number, Box> {
  const out = new Map<number, Box>();
  const p = Array.isArray(plan.plazas) && plan.plazas.length % 5 === 0 ? plan.plazas : [];
  for (let i = 0; i < p.length; i += 5) if (nodes.has(p[i]!)) out.set(p[i]!, [p[i + 1]!, p[i + 2]!, p[i + 3]!, p[i + 4]!]);
  return out;
}
