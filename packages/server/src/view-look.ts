/**
 * What `look` says about the window itself: what is in view (names told apart, and marked as old
 * after a camera request of the agent the window has not reported on), the map, the code panel (a file that is gone),
 * and what the lens Relations shows around the selection.
 */

import {
  cityGraph,
  DEFAULT_FOCUS,
  Flag,
  kindMask,
  MAX_ARC_DEPTH,
  NodeKind,
  type Arc,
  type CityGraph,
  type CityPackage,
  type Focus,
  type ResolvedScene,
  type ViewState,
} from "@codecivitas/core";
import type { ModelStore } from "./store.js";

const fmt = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

/** What `look` needs of the store (a `ModelStore`). */
type Names = Pick<ModelStore, "label" | "nodeOf" | "city">;

/**
 * Names of nodes, told apart where two share a label: a city and its root district (the namespace named like the
 * project) are one entry, "X (city and its root namespace)"; any other pair gets its ID.
 */
export function distinctNames(store: Names, ids: readonly string[]): string[] {
  const { city, nodeOf } = store;
  const byLabel = new Map<string, string[]>();
  for (const id of ids) {
    const l = store.label(id);
    const list = byLabel.get(l);
    if (list) list.push(id);
    else byLabel.set(l, [id]);
  }
  const out: string[] = [];
  const done = new Set<string>();
  for (const id of ids) {
    if (done.has(id)) continue;
    const label = store.label(id);
    const same = byLabel.get(label)!;
    if (same.length === 1) {
      out.push(label);
      done.add(id);
      continue;
    }
    const node = nodeOf.get(id);
    const kind = node !== undefined ? city.kind[node] : undefined;
    // A city with a root district of its own name among them: one entry.
    const root = kind === NodeKind.City ? same.find((o) => o !== id && nodeOf.get(o) !== undefined && city.parent[nodeOf.get(o)!] === node && city.kind[nodeOf.get(o)!] === NodeKind.District) : undefined;
    const cityOf = kind === NodeKind.District && node !== undefined ? same.find((o) => o !== id && nodeOf.get(o) === city.parent[node]) : undefined;
    if (root || cityOf) {
      out.push(`${label} (city and its root namespace)`);
      done.add(id);
      done.add((root ?? cityOf)!);
      continue;
    }
    out.push(`${label} = ${id}`);
    done.add(id);
  }
  return out;
}

/**
 * "In view: …" from the window's last report, or why it is not known: after a camera request the window confirmed
 * later than it last reported, what it reported is from before the flight. Null when nothing is known.
 */
export function inViewLine(store: Names | null, state: ViewState, stateAt: number, camera: { at: number; frame: readonly string[] } | null, now: number = Date.now()): string | null {
  if (camera && camera.at > stateAt) {
    const ago = Math.max(0, Math.round((now - camera.at) / 1000));
    const framed = camera.frame.length === 0 ? "the whole solution" : store ? distinctNames(store, camera.frame.slice(0, 8)).join(", ") + (camera.frame.length > 8 ? ` and ${camera.frame.length - 8} more` : "") : camera.frame.slice(0, 8).join(", ");
    return `In view: as your camera request ${ago}s ago framed it (${framed}); the window reports its view again after the next move of the user.`;
  }
  if (state.inView.length === 0) return null;
  const names = store ? distinctNames(store, state.inView.slice(0, 8)) : state.inView.slice(0, 8);
  return `In view: ${names.join(", ")}${state.inView.length > 8 ? ` and ${state.inView.length - 8} more` : ""}`;
}

const MAP_REASON: Record<string, string> = {
  "no-webgl": "WebGL 2 could not start here",
  "context-lost": "the graphics context was lost and did not come back",
  software: "the graphics card draws in software",
  chosen: "chosen in the settings",
};

/** The line on the map: the 2D map instead of the 3D city, or the map view of the 3D city. Null otherwise. */
export function mapLine(state: ViewState): string | null {
  if (state.map2d) {
    const why = MAP_REASON[state.map2d] ?? state.map2d;
    return `View: 2D map instead of the 3D city (no GPU drawing: ${why}); heights, floors and tilt are not shown, and camera requests are carried out from above.`;
  }
  if (state.mapView) return "View: map from above (2D, north up). A camera request switches back to the 3D city.";
  return null;
}

/**
 * The code panel for `look` and `show`: what it shows, and when the file of the symbol is not on disk any more (the
 * analysis is older than the code: renamed, moved or deleted), that it shows no source.
 */
export function codePanelLook(store: Pick<ModelStore, "describeOpen" | "openFile">, open: { symbol: string; line?: number }): { text: string; missing: boolean } {
  const text = store.describeOpen(open.symbol, open.line);
  const file = store.openFile(open.symbol);
  if (file && file.found === false) {
    return { text: `${text}; its file is not on disk any more (renamed, moved or deleted after the analysis), so the panel shows no source`, missing: true };
  }
  return { text, missing: false };
}

/** Do two scenes ask the lens Relations the same (selection, lens, focus)? */
export function sameShownScene(a: Pick<ResolvedScene, "select" | "lens" | "focus">, b: Pick<ResolvedScene, "select" | "lens" | "focus">): boolean {
  if (a.lens !== b.lens || a.select.length !== b.select.length) return false;
  const s = new Set(a.select);
  if (!b.select.every((id) => s.has(id))) return false;
  return JSON.stringify(a.focus ?? null) === JSON.stringify(b.focus ?? null);
}

const DIRECTION_TEXT: Record<Focus["direction"], string> = { in: "who uses it", out: "what it uses", both: "both directions" };

/** What the window said it draws, and from where. */
export interface DrawnRelations {
  incoming: number;
  outgoing: number;
  truncated?: boolean;
  collapse?: "building" | "district" | "city";
  /** `state`: the window's own report of now; `scene`: its answer to the agent's last scene, which is still the scene. */
  from: "state" | "scene";
}

/**
 * The lines of `look` in the lens Relations: what is related to the selection, from the model (direct users and uses
 * with their code locations, the farther ones by distance, the strongest by name), and what the window draws, as it
 * reported it. Without a selection: the main connections between cities.
 */
export function relationsLook(store: ModelStore, scene: Pick<ResolvedScene, "select" | "focus">, drawn: DrawnRelations | null): string[] {
  const label = (id: string) => store.label(id);
  if (scene.select.length === 0) {
    const { arcs } = store.arcs({ from: [], direction: "both", depth: 1, collapse: "city" });
    // One arc per pair and kind of relation: a pair is named once, with the relations of every kind.
    const pairs = new Map<string, { from: string; to: string; count: number; edges: number }>();
    for (const a of arcs) {
      const key = `${a.from}\u0000${a.to}`;
      const p = pairs.get(key);
      if (p) {
        p.count += a.count;
        p.edges += a.edges;
      } else pairs.set(key, { from: a.from, to: a.to, count: a.count, edges: a.edges });
    }
    const top = [...pairs.values()].sort((a, b) => b.edges - a.edges || b.count - a.count).slice(0, 3);
    if (top.length === 0) return ["Relations: no selection; there are no relations between the cities to show."];
    return [`Relations: no selection, so the window shows the main connections between cities: ${top.map((a) => `${label(a.from)} → ${label(a.to)} (${plural(a.edges, "relation")})`).join("; ")}.`];
  }
  const focus = scene.focus ?? DEFAULT_FOCUS;
  const { arcs, truncated } = store.arcs({ from: [...scene.select], direction: focus.direction, depth: focus.depth, collapse: "building", ...(focus.kinds?.length ? { kinds: focus.kinds } : {}) });
  const inFocus = new Set(scene.select);
  const isTest = (id: string) => {
    const n = store.nodeOf.get(id);
    return n !== undefined && (store.city.flags[n]! & Flag.Test) !== 0;
  };
  // The counts come from all relations, not from the arcs the window is sent (at most 500, the nearest and strongest):
  // the lens Impact and `counts.dependents` count the same.
  const counted = relationCounts(store.city, scene.select, focus);
  // Per far end: the nearest distance and the code locations on either side.
  const users = new Map<string, { d: number; count: number; kinds: Set<string> }>();
  const uses = new Map<string, { d: number; count: number; kinds: Set<string> }>();
  const add = (map: typeof users, id: string, a: Arc) => {
    const e = map.get(id);
    if (!e) map.set(id, { d: a.distance, count: a.count, kinds: new Set([a.kind]) });
    else {
      e.d = Math.min(e.d, a.distance);
      e.count += a.count;
      e.kinds.add(a.kind);
    }
  };
  // Arcs point from the dependant to the dependency: towards the selection is a user, away from it a use. Farther arcs
  // continue a nearer one, so the nearer ones come first.
  for (const a of [...arcs].sort((x, y) => x.distance - y.distance)) {
    const fromIn = inFocus.has(a.from);
    const toIn = inFocus.has(a.to);
    if (fromIn === toIn) {
      if (fromIn) continue;
      if (focus.direction === "in" || (focus.direction === "both" && users.has(a.to))) add(users, a.from, a);
      else if (focus.direction === "out" || (focus.direction === "both" && uses.has(a.from))) add(uses, a.to, a);
    } else if (toIn) add(users, a.from, a);
    else add(uses, a.to, a);
  }
  const side = (map: typeof users, verb: string): string | null => {
    const near = [...map].filter(([, e]) => e.d === 1);
    if (map.size === 0) return null;
    const tests = near.filter(([id]) => isTest(id)).length;
    const locations = near.reduce((s, [, e]) => s + e.count, 0);
    const far = map.size - near.length;
    return `${verb} ${plural(near.length - tests, "type")}${tests > 0 ? ` (+${fmt(tests)} in tests)` : ""}, ${plural(locations, "code location")}${far > 0 ? `; ${fmt(far)} more farther away` : ""}`;
  };
  const what = counted
    ? [focus.direction !== "out" ? sideText(counted.users, "used by", counted.oneType) : null, focus.direction !== "in" ? sideText(counted.uses, "uses", counted.oneType) : null].filter((x): x is string => x !== null)
    : [focus.direction !== "out" ? side(users, "used by") : null, focus.direction !== "in" ? side(uses, "uses") : null].filter((x): x is string => x !== null);
  const selected = scene.select.slice(0, 3).map(label).join(", ") + (scene.select.length > 3 ? ` and ${scene.select.length - 3} more` : "");
  const kinds = focus.kinds?.length ? `, ${focus.kinds.join(", ")} only` : "";
  const cut = counted ? "" : truncated ? " (more than the server answers; the nearest and strongest)" : "";
  const out = [`Relations of ${selected} (${DIRECTION_TEXT[focus.direction]}, depth ${focus.depth}${kinds}): ${what.length > 0 ? what.join("; ") : "none in the model"}${cut}.`];
  if (counted && truncated && !drawn?.truncated) out.push("The window is sent only the nearest and strongest of these relations; the counts are all of them.");
  const strongest = [
    ...[...users].filter(([, e]) => e.d === 1).map(([id, e]) => ({ text: `← ${label(id)}`, e })),
    ...[...uses].filter(([, e]) => e.d === 1).map(([id, e]) => ({ text: `→ ${label(id)}`, e })),
  ]
    .sort((a, b) => b.e.count - a.e.count || (a.text < b.text ? -1 : 1))
    .slice(0, 4);
  if (strongest.length > 0) out.push(`Strongest: ${strongest.map((s) => `${s.text} (${[...s.e.kinds].join("/")}, ${fmt(s.e.count)})`).join("; ")}.`);
  if (drawn) {
    const grouped = drawn.collapse && drawn.collapse !== "building" ? `; far ends grouped by ${drawn.collapse}` : "";
    const cut = drawn.truncated ? "; only the nearest and strongest are drawn" : "";
    out.push(`The window draws ${fmt(drawn.incoming)} incoming and ${fmt(drawn.outgoing)} outgoing relations${grouped}${cut}${drawn.from === "scene" ? " (as it confirmed your last scene)" : ""}.`);
  }
  return out;
}

/** One side of the lens Relations, counted over all relations: distinct types at distance 1 and farther. */
export interface RelationSide {
  /** Types at distance 1 outside test projects, and in them; both include the selection's own nested types. */
  types: number;
  tests: number;
  /** Of `types` and `tests`, nested in a selected type (their outermost type is selected). */
  nested: number;
  nestedTests: number;
  /** Code locations of the relations at distance 1, without those of the nested types counted in `nested`. */
  locations: number;
  /** Code locations of the relations of those nested types. */
  nestedLocations: number;
  /** Types farther away (distance 2 up to the depth). */
  far: number;
}

interface Outgoing {
  start: Uint32Array;
  to: Uint32Array;
  bits: Uint8Array;
  locations: Uint32Array;
}
const outgoing = new WeakMap<CityGraph, Outgoing>();

/** The relations of a graph by the type that depends (the graph keeps them by the type depended on), built once. */
function outgoingOf(graph: CityGraph): Outgoing {
  const known = outgoing.get(graph);
  if (known) return known;
  const n = graph.nodeCount;
  const start = new Uint32Array(n + 1);
  for (let k = 0; k < graph.relations; k++) start[graph.inFrom[k]! + 1]!++;
  for (let i = 0; i < n; i++) start[i + 1]! += start[i]!;
  const cursor = start.slice(0, n);
  const to = new Uint32Array(graph.relations);
  const bits = new Uint8Array(graph.relations);
  const locations = new Uint32Array(graph.relations);
  for (let v = 0; v < n; v++) {
    for (let k = graph.inStart[v]!, end = graph.inStart[v + 1]!; k < end; k++) {
      const at = cursor[graph.inFrom[k]!]!++;
      to[at] = v;
      bits[at] = graph.inBits[k]!;
      locations[at] = graph.inLocations[k]!;
    }
  }
  const out = { start, to, bits, locations };
  outgoing.set(graph, out);
  return out;
}

/**
 * What the lens Relations counts around a selection, over all type relations of the city (`cityGraph`), not over the
 * arcs the window is sent: distinct types by side, as the lens Impact counts its direct stage and `counts.dependents`
 * counts. Each side is its own search, as `queryArcs` does it. Null without relations.
 */
export function relationCounts(city: CityPackage, select: readonly string[], focus: Focus): { users: RelationSide; uses: RelationSide; oneType: boolean } | null {
  const graph = cityGraph(city);
  if (!graph) return null;
  const n = graph.nodeCount;
  const inFocus = new Uint8Array(n);
  const nodes: number[] = [];
  let groups = 0;
  for (const id of select) {
    const node = graph.nodeOfId.get(id);
    if (node === undefined) continue;
    const building = city.kind[node] === NodeKind.Building;
    if (!building) groups++;
    const end = building ? node + 1 : city.subtreeEnd[node]!;
    for (let i = node; i < end; i++) {
      if (city.kind[i] !== NodeKind.Building || inFocus[i]) continue;
      inFocus[i] = 1;
      nodes.push(i);
    }
  }
  const mask = kindMask(focus.kinds);
  const depth = Math.max(1, Math.min(MAX_ARC_DEPTH, Math.floor(focus.depth) || 1));
  const search = (start: Uint32Array, other: Uint32Array, bits: Uint8Array, locations: Uint32Array): RelationSide => {
    const side: RelationSide = { types: 0, tests: 0, nested: 0, nestedTests: 0, locations: 0, nestedLocations: 0, far: 0 };
    const distance = new Uint8Array(n);
    let current = nodes;
    for (let hop = 1; hop <= depth && current.length > 0; hop++) {
      const next: number[] = [];
      for (const v of current) {
        for (let k = start[v]!, end = start[v + 1]!; k < end; k++) {
          if (!((mask >> (bits[k]! & 7)) & 1)) continue;
          const u = other[k]!;
          if (inFocus[u]) continue;
          const o = graph.outermost[u]!;
          const own = hop === 1 && o >= 0 && o !== u && inFocus[o] === 1;
          if (hop === 1) {
            if (own) side.nestedLocations += locations[k]!;
            else side.locations += locations[k]!;
          }
          if (distance[u]) continue;
          distance[u] = hop;
          next.push(u);
          if (hop > 1) {
            side.far++;
            continue;
          }
          const test = (city.flags[u]! & Flag.Test) !== 0;
          if (test) side.tests++;
          else side.types++;
          if (own && test) side.nestedTests++;
          else if (own) side.nested++;
        }
      }
      current = next;
    }
    return side;
  };
  const out = outgoingOf(graph);
  return {
    users: search(graph.inStart, graph.inFrom, graph.inBits, graph.inLocations),
    uses: search(out.start, out.to, out.bits, out.locations),
    oneType: groups === 0 && nodes.length === 1,
  };
}

/**
 * "used by 52 types (+244 in tests), 1,857 code locations, besides its own 51 nested types; 900 more farther away", or
 * null for a side without relations. The nested types of the selection live inside it: named apart, never as users.
 */
function sideText(c: RelationSide, verb: string, oneType: boolean): string | null {
  if (c.types + c.tests + c.far === 0) return null;
  const own = c.nested + c.nestedTests;
  const others = c.types - c.nested;
  const tests = c.tests - c.nestedTests;
  const nestedWords = oneType ? `its own ${plural(own, "nested type")}` : `${plural(own, "type")} nested in the selection`;
  const far = c.far > 0 ? `; ${fmt(c.far)} more farther away` : "";
  if (others === 0 && tests === 0 && own > 0) return `${verb} only ${nestedWords}, ${plural(c.nestedLocations, "code location")}${far}`;
  return `${verb} ${plural(others, "type")}${tests > 0 ? ` (+${fmt(tests)} in tests)` : ""}, ${plural(c.locations, "code location")}${own > 0 ? `, besides ${nestedWords}` : ""}${far}`;
}
