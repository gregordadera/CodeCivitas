/**
 * A city plan made under other rules: by an older or newer CodeCivitas, with another `metric` (`LAYOUT_METRIC`) or
 * another schema. Its lots do not fit the rules of now, so `layoutCity` lays the city out anew (rule 7). What the plan
 * says beyond its lots is carried over where it does not depend on the rules:
 *
 * - **Where the buildings of a district stood relative to each other.** A building moved or traded by hand in the build
 *   mode (`moveLot`, `swapLots`), or placed by an accepted proposal, stands where the user put it, among its neighbours.
 *   A fresh layout would put it back in alphabetical order. The new lots are those of the fresh layout; buildings of the
 *   same footprint (and the same place of the zoning) in the same district trade them, so that each stands as near to
 *   where it stood in the old district as the new lots allow. The exact spot (metres) is not kept: it was one of the old
 *   rules.
 * - The district a building stands in is its namespace, never a choice; the zoning (forms, places, rings) is kept
 *   outside the plan and followed by every layout; both stay without help from here.
 *
 * Pure and deterministic: the same fresh plan and old plan give the same arrangement.
 */

import type { LayoutZoning } from "../zoning.js";
import { LAYOUT_METRIC } from "./params.js";
import { PLAN_SCHEMA, type CityPlan } from "./plan.js";

/** The schemas of city plans: `codecivitas.plan/<version>`. */
const PLAN_SCHEMA_FAMILY = "codecivitas.plan/";

/** Groups larger than this are matched in reading order instead of pair by pair (the pairs grow with the square). */
const PAIRWISE_MAX = 512;

/**
 * The plan when it is a city plan made under other rules (another `metric` or another schema version) whose nodes can
 * still be read (ids, parents, rects, fields); null for none, for a plan of the rules of now, and for anything else.
 */
export function outdatedPlan(plan: CityPlan | null | undefined): CityPlan | null {
  if (!plan || typeof plan !== "object") return null;
  const schema: unknown = plan.schema;
  const metric: unknown = plan.metric;
  if (typeof schema !== "string" || !schema.startsWith(PLAN_SCHEMA_FAMILY) || typeof metric !== "string") return null;
  if (schema === PLAN_SCHEMA && metric === LAYOUT_METRIC) return null;
  const { ids, parents, rects, fields } = plan;
  if (!Array.isArray(ids) || !Array.isArray(parents) || !Array.isArray(rects) || !Array.isArray(fields)) return null;
  const n = ids.length;
  if (parents.length !== n || rects.length !== n * 4 || fields.length % 5 !== 0) return null;
  if (!ids.every((id) => typeof id === "string")) return null;
  if (!rects.every((v) => typeof v === "number" && Number.isFinite(v)) || !fields.every((v) => typeof v === "number" && Number.isFinite(v))) return null;
  if (!parents.every((p, i) => Number.isInteger(p) && p >= -1 && p < n && p !== i)) return null;
  return plan;
}

/** What `carryArrangement` carried over. */
export interface CarriedArrangement {
  /** The fresh plan with the buildings on their carried lots; the fresh plan itself when none changed lot. */
  plan: CityPlan;
  /** Buildings of the old plan found in the same district again: each stands as near to its old place as the lots allow. */
  buildings: number;
  /** Of those, the buildings that stand on another lot than the fresh layout gave them. */
  moved: number;
}

/**
 * The fresh plan of a city with its buildings arranged as in the old plan: per district, the buildings of one footprint
 * and one place of the zoning that the old plan has in the same district trade their fresh lots, so that each takes the
 * lot nearest to where it stood (positions measured relative to the building field, so a field of another size
 * compares). The nearest pairs are taken first; ties go by the order of the plans. Lots, footprints and everything else
 * of the fresh plan stay; a layout with the plan returned keeps every lot (as after `swapLots`).
 */
export function carryArrangement(fresh: CityPlan, old: CityPlan, zoning?: LayoutZoning | null): CarriedArrangement {
  const oldAt = new Map<string, number>();
  for (let i = 0; i < old.ids.length; i++) oldAt.set(old.ids[i]!, i);
  const oldFields = fieldsOf(old);
  const freshFields = fieldsOf(fresh);
  const isParent = new Uint8Array(fresh.ids.length);
  for (const p of fresh.parents) if (p >= 0) isParent[p] = 1;

  // The buildings of each fresh district by footprint and place, with their old place, in plan order.
  const groups = new Map<string, { buildings: number[]; from: [number, number][] }>();
  for (let j = 0; j < fresh.ids.length; j++) {
    const id = fresh.ids[j]!;
    const d = fresh.parents[j]!;
    if (d < 0 || id.startsWith("~") || isParent[j] || !freshFields.has(d)) continue;
    const o = oldAt.get(id);
    if (o === undefined) continue;
    const od = old.parents[o]!;
    if (od < 0 || old.ids[od] !== fresh.ids[d]) continue;
    const from = relativeCentre(old, oldFields.get(od), o);
    if (!from) continue;
    const place = zoning?.types?.get(id)?.place ?? "normal";
    const key = `${d}|${fresh.rects[j * 4 + 2]}|${fresh.rects[j * 4 + 3]}|${place}`;
    const group = groups.get(key);
    if (group) {
      group.buildings.push(j);
      group.from.push(from);
    } else groups.set(key, { buildings: [j], from: [from] });
  }

  let buildings = 0;
  let moved = 0;
  let rects: number[] | null = null;
  for (const [key, { buildings: list, from }] of groups) {
    buildings += list.length;
    if (list.length < 2) continue;
    const field = freshFields.get(Number(key.slice(0, key.indexOf("|"))));
    const to = list.map((j) => relativeCentre(fresh, field, j)!);
    const lotOf = list.length <= PAIRWISE_MAX ? nearestPairs(from, to) : readingOrder(from, to);
    for (let k = 0; k < list.length; k++) {
      const l = lotOf[k]!;
      if (l === k) continue;
      rects ??= fresh.rects.slice();
      const b = list[k]!;
      const owner = list[l]!;
      rects[b * 4] = fresh.rects[owner * 4]!;
      rects[b * 4 + 1] = fresh.rects[owner * 4 + 1]!;
      moved++;
    }
  }
  return { plan: rects ? { ...fresh, rects } : fresh, buildings, moved };
}

/** Building field per district node: x, z, width, depth (`CityPlan.fields`). */
function fieldsOf(plan: CityPlan): Map<number, [number, number, number, number]> {
  const out = new Map<number, [number, number, number, number]>();
  for (let f = 0; f + 4 < plan.fields.length; f += 5) out.set(plan.fields[f]!, [plan.fields[f + 1]!, plan.fields[f + 2]!, plan.fields[f + 3]!, plan.fields[f + 4]!]);
  return out;
}

/** The centre of a building relative to the building field of its district (0..1 each way), or null without a field. */
function relativeCentre(plan: CityPlan, field: [number, number, number, number] | undefined, i: number): [number, number] | null {
  if (!field) return null;
  const r = plan.rects;
  const w = Math.max(1, field[2]);
  const d = Math.max(1, field[3]);
  return [(r[i * 4]! + r[i * 4 + 2]! / 2) / w, (r[i * 4 + 1]! + r[i * 4 + 3]! / 2) / d];
}

/** For each building k the lot it takes: the nearest pairs of old place and lot first, ties by building, then by lot. */
function nearestPairs(from: readonly [number, number][], to: readonly [number, number][]): number[] {
  const n = from.length;
  const pairs: { k: number; l: number; d: number }[] = [];
  for (let k = 0; k < n; k++) {
    for (let l = 0; l < n; l++) pairs.push({ k, l, d: (from[k]![0] - to[l]![0]) ** 2 + (from[k]![1] - to[l]![1]) ** 2 });
  }
  pairs.sort((a, b) => a.d - b.d || a.k - b.k || a.l - b.l);
  const lotOf = new Array<number>(n).fill(-1);
  const taken = new Uint8Array(n);
  let left = n;
  for (const p of pairs) {
    if (lotOf[p.k] !== -1 || taken[p.l]) continue;
    lotOf[p.k] = p.l;
    taken[p.l] = 1;
    if (--left === 0) break;
  }
  return lotOf;
}

/** For each building k the lot it takes, for large groups: both in reading order (rows north to south, then west to east). */
function readingOrder(from: readonly [number, number][], to: readonly [number, number][]): number[] {
  const n = from.length;
  const rows = Math.max(1, Math.round(Math.sqrt(n)));
  const order = (p: readonly [number, number][]) =>
    p
      .map((_, i) => i)
      .sort((a, b) => Math.min(rows - 1, Math.floor(p[a]![1] * rows)) - Math.min(rows - 1, Math.floor(p[b]![1] * rows)) || p[a]![0] - p[b]![0] || a - b);
  const buildings = order(from);
  const lots = order(to);
  const lotOf = new Array<number>(n);
  for (let r = 0; r < n; r++) lotOf[buildings[r]!] = lots[r]!;
  return lotOf;
}
