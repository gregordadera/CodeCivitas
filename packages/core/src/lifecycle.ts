/**
 * Readers and lens data for the lifecycle of types (`include: ["lifecycle"]`, AICB 0.5.530.215): who creates a type,
 * who hands it out, which types take it injected, which refer to it.
 *
 * Each bucket lists at most `analyses.lifecycle.cap` IDs and carries `<bucket>Total`. A total of 0 is measured none; an
 * absent total with nothing listed is not known. A reader keeps both apart (`total: 0` against `total: null`). The
 * buckets overlap on purpose (a factory that creates a type also provides it; referencedBy is the umbrella on the
 * type level). Pure functions; the model is never changed.
 */

import { LIFECYCLE_BUCKETS, type LifecycleBucket, type Model, type TypeNode } from "./model.js";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";

/** One bucket of a type's lifecycle. */
export interface LifecycleList {
  /** Member IDs (createdBy, providedBy) or type IDs (injectedInto, referencedBy), as listed (ordinal). */
  ids: string[];
  /** All of them; 0 is measured none. Null: the model does not say (no total, nothing listed). */
  total: number | null;
  /** More exist than are listed. */
  capped: boolean;
}

export type TypeLifecycleReading = Record<LifecycleBucket, LifecycleList>;

/** One bucket as written: the IDs without repeats, the total never below the IDs listed. */
function readList(raw: Record<string, unknown>, bucket: LifecycleBucket): LifecycleList {
  const ids: string[] = [];
  const list = raw[bucket];
  if (Array.isArray(list)) for (const id of list) if (isText(id) && !ids.includes(id)) ids.push(id);
  const written = raw[`${bucket}Total`];
  const total = isCount(written) ? Math.max(written, ids.length) : ids.length > 0 ? ids.length : null;
  return { ids, total, capped: total !== null && total > ids.length };
}

/** A type's `lifecycle`, or null when it is absent or foreign. */
export function readLifecycle(raw: unknown): TypeLifecycleReading | null {
  if (!isObject(raw)) return null;
  const out = {} as TypeLifecycleReading;
  let any = false;
  for (const b of LIFECYCLE_BUCKETS) {
    out[b] = readList(raw, b);
    if (out[b].total !== null) any = true;
  }
  return any ? out : null;
}

export interface LifecycleLens {
  /** Most IDs listed per bucket; null when the model does not say. */
  cap: number | null;
  /** Per type ID with a lifecycle. */
  byType: Record<string, TypeLifecycleReading>;
  /** Types per bucket with at least one (measured), and types the model has no lifecycle for. */
  typesWith: Record<LifecycleBucket, number>;
  notKnown: number;
  /**
   * Types measured to be created, provided and injected by nothing (all three totals 0), but referenced: candidates
   * for a closer look (a static helper, a type made by a container or by reflection). Sorted by ID.
   */
  neverMade: string[];
}

/** A type code makes instances of: no interface, enum or delegate, not static, not abstract. */
function makeable(t: TypeNode): boolean {
  if (t.kind === "interface" || t.kind === "enum" || t.kind === "delegate") return false;
  const mods = Array.isArray(t.modifiers) ? t.modifiers : [];
  return !mods.includes("static") && !mods.includes("abstract");
}

/** The lens data of lifecycles; null without `analyses.lifecycle`. */
export function lifecycleLens(model: Pick<Model, "types" | "analyses">): LifecycleLens | null {
  const a = model.analyses?.lifecycle;
  if (!isObject(a) || !isCount(a.version) || a.version < 1) return null;
  const byType: Record<string, TypeLifecycleReading> = {};
  const typesWith = { createdBy: 0, providedBy: 0, injectedInto: 0, referencedBy: 0 } as Record<LifecycleBucket, number>;
  let notKnown = 0;
  const neverMade: string[] = [];
  for (const t of model.types as TypeNode[]) {
    const l = readLifecycle(t.lifecycle);
    if (!l) {
      notKnown++;
      continue;
    }
    byType[t.id] = l;
    for (const b of LIFECYCLE_BUCKETS) if ((l[b].total ?? 0) > 0) typesWith[b]++;
    if (l.createdBy.total === 0 && l.providedBy.total === 0 && l.injectedInto.total === 0 && (l.referencedBy.total ?? 0) > 0 && makeable(t)) neverMade.push(t.id);
  }
  neverMade.sort();
  return { cap: isCount(a.cap) && a.cap > 0 ? a.cap : null, byType, typesWith, notKnown, neverMade };
}

/** "3", "10 of 117", "none", "not known": a bucket's count as a card shows it. */
export function lifecycleCountText(list: LifecycleList): string {
  if (list.total === null) return "not known";
  if (list.total === 0) return "none";
  return list.capped ? `${list.ids.length} of ${list.total}` : String(list.total);
}
