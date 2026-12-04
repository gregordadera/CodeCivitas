/**
 * The light cone of the agent's trail: the neighbourhood of what the agents read last, so the city lights
 * what they are likely to read next. Neighbours are callers and callees, base types and implementations, and injected
 * services: member relations (calls, overrides and interface members it implements) where the model has them, else the relations of the member's type.
 *
 * A cone stays a cone in a large city: it lights at most `max` buildings (200), each lit node passes the light on to
 * a few of its strongest neighbours only (16 at distance 1, 6 at distance 2), so a hub (a logger a thousand types
 * call) lights 16 buildings, not a thousand. Deterministic: neighbours are ranked by the number of code locations,
 * then kind, then ID; seeds take turns. Pure; the graph is built once per model.
 */

import type { Model } from "./model.js";
import { trailAge, type AgentTrail } from "./agent-trail.js";

/** The relations a cone follows, by kind. Rank: the lower comes first among neighbours of equal weight. */
const CONE_KINDS: Record<string, number> = { inherit: 0, inject: 1, call: 2 };

export type ConeVia = "call" | "inherit" | "inject";

interface Neighbour {
  id: string;
  weight: number;
  via: ConeVia;
}

/** The neighbours of every type and member, ranked; built once per model with `coneGraph`. */
export interface ConeGraph {
  /** The type a node stands on (itself for a type). */
  readonly building: ReadonlyMap<string, string>;
  /** Ranked neighbours of a node. */
  neighbours(id: string): readonly Neighbour[];
  /** True when members follow member relations (the model has `memberEdges`). */
  readonly memberRelations: boolean;
}

export function coneGraph(model: Model): ConeGraph {
  const steps = coneGraphSteps(model);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** `coneGraph` in pieces, for a large model: yields between them so a server stays responsive. */
export function* coneGraphSteps(model: Model): Generator<void, ConeGraph, undefined> {
  const building = new Map<string, string>();
  let n = 0;
  for (const t of model.types) {
    building.set(t.id, t.id);
    if ((++n & 4095) === 0) yield;
  }
  for (const m of model.members ?? []) {
    if (building.has(m.type)) building.set(m.id, m.type);
    if ((++n & 4095) === 0) yield;
  }

  // The relations as they come, per node; merged and ranked when a cone first asks for a node (a cone touches a few
  // hundred nodes, a model has up to a million relations).
  const raw = new Map<string, Neighbour[]>();
  const link = (a: string, b: string, weight: number, via: ConeVia) => {
    if (a === b) return;
    const list = raw.get(a);
    if (list) list.push({ id: b, weight, via });
    else raw.set(a, [{ id: b, weight, via }]);
  };
  const isType = (id: string) => building.get(id) === id;
  for (const e of model.edges) {
    if ((++n & 4095) === 0) yield;
    const kind = e.kind as string;
    if (CONE_KINDS[kind] === undefined || e.docCrefOnly) continue;
    if (!isType(e.from) || !isType(e.to)) continue;
    const w = Math.max(1, e.count);
    link(e.from, e.to, w, kind as ConeVia);
    link(e.to, e.from, w, kind as ConeVia);
  }
  const memberRelations = model.memberEdges !== undefined;
  if (memberRelations) {
    for (const e of model.memberEdges!) {
      if ((++n & 4095) === 0) yield;
      if (e.kind !== "call" || e.docCrefOnly) continue;
      if (!building.has(e.from) || !building.has(e.to) || isType(e.from) || isType(e.to)) continue;
      const w = Math.max(1, e.count);
      link(e.from, e.to, w, "call");
      link(e.to, e.from, w, "call");
    }
    for (const m of model.members ?? []) {
      if ((++n & 4095) === 0) yield;
      const bases = [...(typeof m.overrides === "string" ? [m.overrides] : (m.overrides ?? [])), ...(m.implements ?? [])];
      for (const base of bases) {
        if (!building.has(base) || isType(base) || !building.has(m.id)) continue;
        link(m.id, base, 1, "inherit");
        link(base, m.id, 1, "inherit");
      }
    }
  }
  const ranked = new Map<string, Neighbour[]>();
  const rankedOf = (id: string): Neighbour[] | undefined => {
    const done = ranked.get(id);
    if (done) return done;
    const list = raw.get(id);
    if (!list) return undefined;
    const merged = new Map<string, Neighbour>();
    for (const n of list) {
      const old = merged.get(n.id);
      if (!old) merged.set(n.id, { ...n });
      else {
        old.weight += n.weight;
        if (CONE_KINDS[n.via]! < CONE_KINDS[old.via]!) old.via = n.via;
      }
    }
    const out = [...merged.values()].sort((a, b) => b.weight - a.weight || CONE_KINDS[a.via]! - CONE_KINDS[b.via]! || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    ranked.set(id, out);
    raw.delete(id);
    return out;
  };
  const none: Neighbour[] = [];
  return {
    building,
    memberRelations,
    neighbours(id) {
      const own = rankedOf(id);
      if (own || isType(id) || memberRelations) return own ?? none;
      // A member of a model without member relations: the relations of its type.
      const type = building.get(id);
      return (type && rankedOf(type)) || none;
    },
  };
}

export interface ConeOptions {
  /** At most this many lit buildings, the seeds' own included. Default 200. */
  max?: number;
  /** Neighbours a seed passes the light on to (distance 1). Default 16. */
  fanout1?: number;
  /** Neighbours a node at distance 1 passes it on to (distance 2). Default 6. */
  fanout2?: number;
}

export const CONE_MAX_BUILDINGS = 200;

/** A lit building. */
export interface ConeBuilding {
  type: string;
  /** 0: read itself (or a member of it); 1 and 2: steps away. */
  distance: 0 | 1 | 2;
  /** The seed the light came from. */
  from: string;
  /** The relation of the last step (absent at distance 0). */
  via?: ConeVia;
}

export interface LightCone {
  /** Seeds that are in the model, in the order given. */
  seeds: string[];
  /** Lit buildings: distance 0, then 1, then 2; within a distance in the order the light reached them. */
  buildings: ConeBuilding[];
  /** Buildings the cone reached but did not light because of `max`. */
  overMax: number;
  /**
   * Neighbours not followed because a node passes the light on to a few only. Counted per relation, not checked
   * against what another path lit (a hub's thousand callers are not walked): "the light could go further".
   */
  overFanout: number;
}

/**
 * The cone of seeds (newest first). Seeds take turns: each passes the light to its first neighbour, then each to its
 * second, and so on, so the newest seed does not take the whole budget.
 */
export function lightCone(graph: ConeGraph, seeds: readonly string[], options: ConeOptions = {}): LightCone {
  const max = options.max ?? CONE_MAX_BUILDINGS;
  const fan1 = options.fanout1 ?? 16;
  const fan2 = options.fanout2 ?? 6;
  const visited = new Set<string>();
  const lit = new Map<string, ConeBuilding>();
  const buildings: ConeBuilding[] = [];
  const reached = new Set<string>();
  let overFanout = 0;

  const light = (node: string, distance: 0 | 1 | 2, from: string, via?: ConeVia) => {
    const type = graph.building.get(node);
    if (!type || lit.has(type)) return;
    reached.add(type);
    if (buildings.length >= max) return;
    const b: ConeBuilding = { type, distance, from };
    if (via) b.via = via;
    lit.set(type, b);
    buildings.push(b);
  };

  const level0: { node: string; from: string }[] = [];
  const used: string[] = [];
  for (const s of seeds) {
    if (!graph.building.has(s) || visited.has(s)) continue;
    visited.add(s);
    used.push(s);
    level0.push({ node: s, from: s });
    light(s, 0, s);
  }

  const spread = (sources: { node: string; from: string }[], fanout: number, distance: 1 | 2): { node: string; from: string }[] => {
    const lists = sources.map((s) => graph.neighbours(s.node));
    const taken = sources.map(() => 0);
    const pos = sources.map(() => 0);
    const next: { node: string; from: string }[] = [];
    for (let round = 0; round < fanout; round++) {
      let any = false;
      for (let i = 0; i < sources.length; i++) {
        const list = lists[i]!;
        // The next neighbour of this source that the light has not reached yet.
        while (pos[i]! < list.length && visited.has(list[pos[i]!]!.id)) pos[i]!++;
        if (pos[i]! >= list.length || taken[i]! >= fanout) continue;
        const n = list[pos[i]!]!;
        pos[i]!++;
        taken[i]!++;
        any = true;
        visited.add(n.id);
        next.push({ node: n.id, from: sources[i]!.from });
        light(n.id, distance, sources[i]!.from, n.via);
      }
      if (!any) break;
    }
    for (let i = 0; i < sources.length; i++) overFanout += lists[i]!.length - pos[i]!;
    return next;
  };

  const level1 = spread(level0, fan1, 1);
  spread(level1, fan2, 2);
  return { seeds: used, buildings, overMax: reached.size - buildings.length, overFanout };
}

/** At most this many symbols start a cone. */
export const CONE_SEEDS_MAX = 12;

/**
 * The seeds of the cone: the symbols read fresh or recently (`trailAge`), newest first, at most `max`; with `agent`,
 * only that agent's (a key of `trailAgentKey`), so two agents at work can each have their own cone.
 */
export function trailConeSeeds(trail: AgentTrail, now: number, options: { max?: number; agent?: string } = {}): string[] {
  const max = options.max ?? CONE_SEEDS_MAX;
  const out: { id: string; last: number }[] = [];
  for (const s of trail.allSymbols()) {
    let last = s.last;
    if (options.agent !== undefined) {
      const a = s.agents.get(options.agent);
      if (!a) continue;
      last = a.last;
    }
    const age = trailAge(last, now);
    if (age !== "fresh" && age !== "recent") continue;
    out.push({ id: s.id, last });
  }
  out.sort((a, b) => b.last - a.last || (a.id < b.id ? -1 : 1));
  return out.slice(0, max).map((x) => x.id);
}
