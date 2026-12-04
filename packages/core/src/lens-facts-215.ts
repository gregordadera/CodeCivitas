/**
 * The lens data of the parts of AICB 0.5.530.215 for the window, in the form a message carries it: Effects, Wiring,
 * Findings (a sight of Health) and Routes (a sight of Security). A server adds these parts to
 * `CodeFacts`; each is null when the model does not carry it, so the window can say why instead of drawing an empty
 * city.
 *
 * Left out to keep the message small, and given per selection instead: the effects per member (floors), the IDs of a
 * type's lifecycle buckets (the counts stay), the trail of a token (`effectTrail`).
 */

import { effectsFacts, type EffectsFacts } from "./lens-effects.js";
import { findingsFacts, type FindingsFacts } from "./lens-insights.js";
import { routesFacts, type RoutesFacts } from "./lens-routes.js";
import { wiringFacts, type ContainerStage, type MadeStage, type WiringFacts } from "./lens-wiring.js";
import { LIFECYCLE_BUCKETS } from "./model.js";
import type { Model } from "./model.js";

/** A type of the lens Wiring on the wire: the lifecycle as counts (null: not known), in `LIFECYCLE_BUCKETS` order. */
export interface WiringTypeWire {
  made: MadeStage;
  container: ContainerStage;
  /** createdBy, providedBy, injectedInto, referencedBy: all of them (0 is measured none, null not known). Absent: no lifecycle. */
  counts?: (number | null)[];
  /** Indices into `registrations`; absent when empty. */
  asImplementation?: number[];
  asService?: number[];
  inTests?: number[];
}

export type WiringWire = Omit<WiringFacts, "byType"> & { byType: Record<string, WiringTypeWire> };

export interface LensFacts215 {
  effects: EffectsFacts | null;
  wiring: WiringWire | null;
  findings: FindingsFacts | null;
  routes: RoutesFacts | null;
}

/** Wiring without the IDs of the lifecycle buckets. */
export function wiringWire(f: WiringFacts): WiringWire {
  const byType: Record<string, WiringTypeWire> = {};
  for (const [id, t] of Object.entries(f.byType)) {
    const w: WiringTypeWire = { made: t.made, container: t.container };
    if (t.lifecycle) w.counts = LIFECYCLE_BUCKETS.map((b) => t.lifecycle![b].total);
    if (t.asImplementation.length > 0) w.asImplementation = t.asImplementation;
    if (t.asService.length > 0) w.asService = t.asService;
    if (t.inTests.length > 0) w.inTests = t.inTests;
    byType[id] = w;
  }
  return { ...f, byType };
}

/** The four parts for a model, each built once per model. */
export function lensFacts215(model: Pick<Model, "types" | "members" | "edges" | "memberEdges" | "projects" | "analyses">): LensFacts215 {
  const wiring = wiringFacts(model);
  return { effects: effectsFacts(model), wiring: wiring ? wiringWire(wiring) : null, findings: findingsFacts(model), routes: routesFacts(model) };
}
