/**
 * City package, `codecivitas.city/0.1`: the laid-out city the view renders.
 *
 * Produced by the layout (core) on the server, consumed by the renderer (view).
 * Arcs are not part of it; the view requests them on demand (`protocol.ts`). The type relations travel once, compact,
 * for the lenses Impact and Architecture (`relations`, optional): the view answers those lenses itself.
 *
 * Layout of the data:
 * - Columnar: one typed array per field, indexed by node.
 * - Nodes are in depth-first pre-order. The subtree of node i is [i, subtreeEnd[i]).
 *   This makes the hierarchy usable as a spatial index for picking and for dimming whole districts.
 * - Hierarchy: land → region (solution folder, optional) → city (project) → district (namespace, nested)
 *   → building (type). Nested types are buildings in the district of their outer type with `Flag.Nested`.
 * - Coordinates: world units ≈ metres, y is up, the ground is y = 0, x grows east, z grows south.
 *   `lot` is the footprint (min corner x, z plus width along x and depth along z) and is set for every node.
 * - Binary columns are little-endian when encoded.
 */

import type { CityAbroad } from "./abroad.js";
import type { CityLayerInfo } from "./lens-layers.js";
import type { MemberKind, NoteForm } from "./model.js";

// Available in browsers and Node >= 16; declared here because core uses no DOM or Node typings.
declare function btoa(data: string): string;
declare function atob(data: string): string;
declare const TextDecoder: (new () => { decode(input: Uint8Array): string }) | undefined;

export const CITY_SCHEMA = "codecivitas.city/0.1" as const;

export const NodeKind = { Land: 0, Region: 1, City: 2, District: 3, Building: 4 } as const;
export type NodeKind = (typeof NodeKind)[keyof typeof NodeKind];

/** Roof shape by type kind; at most five shapes. */
export const Roof = { Flat: 0, Truss: 1, Gable: 2, Kiosk: 3, Other: 4 } as const;
export type Roof = (typeof Roof)[keyof typeof Roof];

/** Static properties as bit flags. Runtime state (selected, dimmed, ...) is not part of the package. */
export const Flag = {
  Abstract: 1 << 0,
  Generated: 1 << 1,
  Test: 1 << 2,
  Landmark: 1 << 3,
  /** Height was capped above the 98th percentile; the real value is in the details. */
  Spire: 1 << 4,
  Nested: 1 << 5,
  /** Project could not be analysed; shown as an outline. */
  NotAnalyzed: 1 << 6,
} as const;

export interface CitySource {
  provider: string;
  solution: string;
  revision?: string;
}

export interface CityBounds {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  maxHeight: number;
}

export interface CityPackage {
  schema: typeof CITY_SCHEMA;
  source: CitySource;
  /** `site` = only land, regions and cities from the solution file (building land); `full` = with buildings. */
  stage: "site" | "full";
  /** Shared string table for IDs and labels. */
  strings: string[];
  nodeCount: number;
  kind: Uint8Array;
  /** Parent node index, -1 for the land. */
  parent: Int32Array;
  subtreeEnd: Int32Array;
  /** Index into `strings`: the model ID or derived ID (see ids.ts). */
  idRef: Uint32Array;
  /** Index into `strings`: the display label (simple type name, last namespace segment, project name). */
  labelRef: Uint32Array;
  /** 4 floats per node: x, z, width, depth. */
  lot: Float32Array;
  /** Rendered height of buildings; 0 for other nodes. */
  height: Float32Array;
  /** Index into `palette`: base colour (by city). Lenses override colours at runtime. */
  color: Uint16Array;
  roof: Uint8Array;
  flags: Uint8Array;
  /** "#rrggbb" */
  palette: string[];
  bounds: CityBounds;

  // --- townscape (optional; missing in packages of older layouts, a view must work without them) ---

  /** Building form per node (`BuildingForm` in townscape.ts): what the type is for. 0 for nodes that are not buildings. */
  form?: Uint8Array;
  /** Per node: doors to the street and whether the form is a guess (`Trait` in townscape.ts). */
  traits?: Uint8Array;
  /** Per node: number of distinct types that depend on the building, saturating at 65535. */
  fanIn?: Uint16Array;
  /**
   * Main connections between cities, strongest first: triples of (node of the dependent city, node of the city it
   * depends on, code locations over all kinds of relations).
   */
  links?: Uint32Array;
  /**
   * Lots that a removed type left behind (brownfields), four floats each: x, z, width, depth. They lie
   * inside a district and stay free until a new building takes them.
   */
  brownfields?: Float32Array;
  /**
   * Squares kept free in the middle of a district of many tall buildings (`LAYOUT.plazaSides`, since layout metric
   * ccl-6), four floats each: x, z, width, depth. No building stands on one; the view shows it as a park. Missing when
   * there are none, and in packages of older layouts.
   */
  plazas?: Float32Array;
  /**
   * Per node: for a city what its project is for, as far as a special place shows it (`ProjectKind` in
   * special-places.ts: benchmark, sample, integration test); 0 for every other node. Written into every package with
   * buildings since the layout knows special places; a view shows none for a package without it.
   */
  projectKind?: Uint8Array;
  /** Height of a building per line of code. With it a view can say how many lines one storey stands for. */
  metresPerLine?: number;
  /**
   * Pure data types folded into the building of their file (`fold.ts`, `konzept/19`), `FOLDED_STRIDE` numbers each:
   * the type's ID and display name (indices into `strings`), what it is (index into `strings`: its `nativeKind`, else
   * its kind, e.g. "type alias", "interface", "enum") and the node of the building it is folded into. Such a type has
   * no node of its own; whoever looks for its ID finds that building (`foldedNodes`). Absent when nothing is folded,
   * so the package of a C# solution has none.
   */
  folded?: Uint32Array;

  // --- landscape (optional; `landscape.ts`, missing in packages of older layouts) ---

  /**
   * Landscape on the borders, six numbers per area: kind (`Landscape`: forest, water, mountains, coast), the node it
   * borders (the city or region it surrounds, the land for mountains and coast), x, z, width, depth. Areas lie inside
   * the land and outside every lot of a city; belts of two neighbours touch but do not cover a third lot.
   */
  areas?: Float32Array;
  /**
   * Ways across the borders, `CROSSING_STRIDE` numbers each: kind (`Crossing`: road, bridge, ferry, footbridge),
   * flags (`CrossingFlag`: against the flow, cycle, minor), node of the dependent city, node of the city it depends
   * on, code locations, width in metres, the two sides it connects (nodes), first point in `crossingPath` and the
   * number of points.
   */
  crossings?: Uint32Array;
  /** Centre lines of the crossings, two numbers per point (x, z), from the side of the dependent city to the other. */
  crossingPath?: Float32Array;
  /**
   * `true` if every two sides that depend on each other, at least one of them a region, have a crossing. Only then does
   * a missing bridge mean that two folders are independent. Not a column: travels as it is.
   */
  crossingsComplete?: boolean;

  // --- abroad (optional; `abroad.ts`, present when the model carries packages or references beside the solution) ---

  /**
   * The land beyond the solution: the harbour with one lot per package south of the coast, the neighbour countries
   * with their cities in fog behind the mountains in the west and north, the border crossings (open or closed) through
   * the mountains and the roads from the cities to them. Everything except the passes and the roads lies outside the
   * land and never east of it (the airport's side). Plain JSON, whole metres. Not a column: travels as it is.
   */
  abroad?: CityAbroad;

  // --- usage (optional; present when the model carries the provider's analysis of use, `analyses.usage`) ---

  /**
   * Per node: what the analysis says about the type (`UsageCode` in the low bits, `UsageBit` above; see
   * `usage-city.ts`). 0 for nodes that are not buildings. Without this column a view shows what it can tell from
   * `fanIn` alone and does not call it a verdict.
   */
  usage?: Uint8Array;
  /** Per node: for a candidate its reasons and doubts as bits, for a root its kind (`reasonsOf`, `doubtsOf`, `rootKindOf`). */
  usageWhy?: Uint16Array;
  /** What stands beside the two columns: where the verdict comes from, islands, notes, unused members. */
  usageInfo?: CityUsageInfo;

  // --- lenses Complexity and Layers (optional; written by `buildCity` through `attachLensData`, `lens-data.ts`) ---

  /**
   * Per node: cyclomatic complexity of the type, summed over its methods (`metrics.complexity`). `METRIC_UNKNOWN`
   * (65535) where the model does not say, `METRIC_MAX` (65534) for that value or more; 0 for nodes that are not
   * buildings. Absent when no type of the model carries the value. The same rules hold for the other `Uint16Array`
   * metric columns.
   */
  complexity?: Uint16Array;
  /** Per node: cognitive complexity of the type (`metrics.cognitive`), when the provider reports it. */
  cognitive?: Uint16Array;
  /** Per node: cyclomatic complexity of the most complex member. Only with members that carry `complexity`. */
  complexityMax?: Uint16Array;
  /** Per node: number of members (`metrics.members`). */
  memberCount?: Uint16Array;
  /** Per node: number of distinct other types the building depends on (the counterpart of `fanIn`). */
  fanOut?: Uint16Array;
  /** Per node: lines of code (`metrics.loc`), exact also for capped buildings (`Flag.Spire`), up to `METRIC_MAX`. */
  lines?: Uint16Array;
  /**
   * Per node: the layer of the type as an entry of `layerInfo.layers` and its origin (`classRef`, `classOrigin`,
   * `classByNames` in `lens-layers.ts`); 0 = none.
   */
  layer?: Uint8Array;
  /** Per node: the role of the type as an entry of `layerInfo.roles`, encoded like `layer`. */
  role?: Uint8Array;
  /** The entries `layer` and `role` refer to, in the order of the legend, with counts and origins. Plain JSON. */
  layerInfo?: CityLayerInfo;

  // --- lenses Impact and Architecture (optional; written by `buildCity` through `attachLensData`) ---

  /**
   * The type relations in node numbers, as `cityGraph` holds them (`lens-graph.ts`, `lens-relations.ts`): with them a
   * view computes `impactOf` and `architectureOf` itself and says what the server's `look` says. Absent in a
   * building-land package and in packages of older layouts; the lenses then say that the relations are not known.
   */
  relations?: CityRelations;
}

/**
 * The type relations of a package (`CityPackage.relations`). Incoming relations per node as CSR, one entry per
 * relation of the model (from, to, kind; a type's relations to itself left out), in the order `cityGraph` reads
 * them: the order decides ties in the cuts of cycles, so a view keeps it to name the same cuts as the server.
 */
export interface CityRelations {
  /** The types that depend on building `i` are `from[start[i] .. start[i + 1])`. Length `nodeCount + 1`. */
  start: Uint32Array;
  from: Uint32Array;
  /** Per relation: the kind (index into `EDGE_KINDS`) in the low three bits, bit 3 uncertain (`RelationBit`). */
  bits: Uint8Array;
  /** Per relation: code locations. */
  locations: Uint32Array;
  /** Pairs (nested building, building of its outermost type): the package does not say otherwise who is outside. */
  outer: Uint32Array;
  /**
   * Relations between cities as the dependency rank judged them, five numbers each: dependent city, city it depends
   * on, code locations, type relations, flow (0 down, 1 against, 2 cycle; `Flow` in graph.ts).
   */
  cities: Uint32Array;
  /** Triples per city: node, dependency rank (0 = depends on nothing), number of the genuine cycle it is merged into or -1. */
  ranks: Int32Array;
}

/** A note that keeps code on purpose, as far as a view names it. */
export interface CityKeepNote {
  form: NoteForm;
  /** The reason as written. */
  text?: string;
  /** The attribute or rule the note was read from. */
  via?: string;
}

/** A member of a used type that the analysis found unused (or used by tests only). */
export interface CityUsageMember {
  id: string;
  name: string;
  kind: MemberKind;
  /** Node of the building the member is a floor of. */
  node: number;
  /** Like one entry of the columns `usage` and `usageWhy`. */
  verdict: number;
  why: number;
  /** Lines of code of the member. */
  lines: number;
  /** A `keep` note on the member itself. */
  note?: CityKeepNote;
  /** Name of the kept code that reaches it, when only kept code does. */
  heldBy?: string;
}

/** The part of the provider's analysis of use that is not one value per node. Plain JSON. */
export interface CityUsageInfo {
  /** Who judged, and when: the legend names it. */
  provider: string;
  providerVersion?: string;
  /** Version of the analysis (`analyses.usage.version`). */
  analysis: number;
  /** ISO time of the analysis, when the model names one. */
  analyzedAt?: string;
  /** Roots per kind, as the provider counted them. */
  roots: Record<string, number>;
  /**
   * Roots of `roots` that no type or member of the model carries, per kind (only kinds with one). An `entryPoint`
   * here is a production file of top-level statements: the program starts there, but no building stands for it.
   */
  unplaced?: Record<string, number>;
  /** Known limits of the analysis, one sentence each. */
  limits: string[];
  /** Projects the analysis left out because code it did not read could use them. */
  notJudgedProjects: number;
  /** Unused buildings that refer only to each other: the nodes of each island, at least two. */
  islands: number[][];
  /** Buildings kept on purpose by a note on the type. */
  kept: ({ node: number } & CityKeepNote)[];
  /** Candidates that only kept code reaches, with the name of that code. */
  held: { node: number; by: string }[];
  /** Unused members of used types; members of a candidate type share its verdict and are not listed. */
  members: CityUsageMember[];
  /**
   * The kind of entry of each building that is a root, where the model names one (`usage.entry`, AICB 0.5.530.209 and later):
   * `topLevel`, `controller`, `mcpTool`, ... (`ENTRY_KINDS`; an unknown kind as written). Nodes ascending. Absent in a
   * package of a model without entry kinds.
   */
  entries?: { node: number; kind: string; via?: string }[];
}

const COLUMNS = ["kind", "parent", "subtreeEnd", "idRef", "labelRef", "lot", "height", "color", "roof", "flags"] as const;
type Column = (typeof COLUMNS)[number];

/** Optional columns per node of the lenses Complexity and Layers (`lens-data.ts`). */
export const LENS_COLUMNS = ["complexity", "cognitive", "complexityMax", "memberCount", "fanOut", "lines", "layer", "role"] as const;
export type LensColumn = (typeof LENS_COLUMNS)[number];

/** Optional columns of the townscape, the landscape and the analysis of use. Those per node have the length of the package, the others any length. */
const EXTRA_COLUMNS = ["form", "traits", "fanIn", "links", "brownfields", "plazas", "projectKind", "usage", "usageWhy", "areas", "crossings", "crossingPath", "folded", ...LENS_COLUMNS] as const;
type ExtraColumn = (typeof EXTRA_COLUMNS)[number];
const EXTRA_PER_NODE = ["form", "traits", "fanIn", "projectKind", "usage", "usageWhy", ...LENS_COLUMNS] as const;

/** Numbers per folded type in `CityPackage.folded`: ID, name, what it is, host node. */
export const FOLDED_STRIDE = 4;

/** A pure data type folded into a building (`CityPackage.folded`). */
export interface FoldedType {
  id: string;
  name: string;
  /** Its `nativeKind`, else its kind: "type alias", "interface", "enum", "namespace". */
  what: string;
  /** The node of the building it is folded into. */
  host: number;
}

/** The folded types of a package, in its order (by host, then by name). Empty when nothing is folded. */
export function foldedTypes(city: CityPackage): FoldedType[] {
  const f = city.folded;
  const out: FoldedType[] = [];
  if (!f) return out;
  for (let k = 0; k + FOLDED_STRIDE <= f.length; k += FOLDED_STRIDE) {
    out.push({ id: city.strings[f[k]!] ?? "", name: city.strings[f[k + 1]!] ?? "", what: city.strings[f[k + 2]!] ?? "", host: f[k + 3]! });
  }
  return out;
}

/**
 * Every ID of the package with its node: the nodes' own IDs, and the IDs of folded types with the node of their host.
 * Whoever holds a type by its ID (a selection, a tour, a bookmark, the agent) finds the building that shows it.
 */
export function nodeIdIndex(city: CityPackage): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < city.nodeCount; i++) map.set(city.strings[city.idRef[i]!]!, i);
  const f = city.folded;
  if (f) for (let k = 0; k + FOLDED_STRIDE <= f.length; k += FOLDED_STRIDE) {
    const id = city.strings[f[k]!]!;
    if (!map.has(id)) map.set(id, f[k + 3]!);
  }
  return map;
}

/** Allocates a package with zeroed columns for `nodeCount` nodes. */
export function allocateCity(nodeCount: number, source: CitySource, stage: CityPackage["stage"]): CityPackage {
  return {
    schema: CITY_SCHEMA,
    source,
    stage,
    strings: [],
    nodeCount,
    kind: new Uint8Array(nodeCount),
    parent: new Int32Array(nodeCount),
    subtreeEnd: new Int32Array(nodeCount),
    idRef: new Uint32Array(nodeCount),
    labelRef: new Uint32Array(nodeCount),
    lot: new Float32Array(nodeCount * 4),
    height: new Float32Array(nodeCount),
    color: new Uint16Array(nodeCount),
    roof: new Uint8Array(nodeCount),
    flags: new Uint8Array(nodeCount),
    palette: [],
    bounds: { minX: 0, minZ: 0, maxX: 0, maxZ: 0, maxHeight: 0 },
  };
}

/** Structural check: array lengths, pre-order, containment of lots. Returns problems, empty if fine. */
export function checkCity(city: CityPackage, epsilon = 1e-3): string[] {
  const problems: string[] = [];
  const n = city.nodeCount;
  for (const c of COLUMNS) {
    const expected = c === "lot" ? n * 4 : n;
    if (city[c].length !== expected) problems.push(`column ${c} has length ${city[c].length}, expected ${expected}`);
  }
  for (const c of EXTRA_PER_NODE) {
    const column = city[c];
    if (column && column.length !== n) problems.push(`column ${c} has length ${column.length}, expected ${n}`);
  }
  if (city.links && city.links.length % 3 !== 0) problems.push("column links must hold triples");
  if (city.brownfields && city.brownfields.length % 4 !== 0) problems.push("column brownfields must hold four numbers per lot");
  if (city.plazas && city.plazas.length % 4 !== 0) problems.push("column plazas must hold four numbers per square");
  if (city.areas && city.areas.length % 6 !== 0) problems.push("column areas must hold six numbers per area");
  if (city.crossings && city.crossings.length % 10 !== 0) problems.push("column crossings must hold ten numbers per crossing");
  if (city.crossingPath && city.crossingPath.length % 2 !== 0) problems.push("column crossingPath must hold two numbers per point");
  if (!!city.crossings !== !!city.crossingPath) problems.push("columns crossings and crossingPath come together");
  if (city.folded) {
    if (city.folded.length % FOLDED_STRIDE !== 0) problems.push(`column folded must hold ${FOLDED_STRIDE} numbers per type`);
    for (let k = 0; k + FOLDED_STRIDE <= city.folded.length; k += FOLDED_STRIDE) {
      const host = city.folded[k + 3]!;
      if (city.folded[k]! >= city.strings.length || city.folded[k + 1]! >= city.strings.length || city.folded[k + 2]! >= city.strings.length) {
        problems.push(`folded type ${k / FOLDED_STRIDE}: string reference out of range`);
        break;
      }
      if (host >= n || city.kind[host] !== NodeKind.Building) {
        problems.push(`folded type ${k / FOLDED_STRIDE}: host ${host} is no building`);
        break;
      }
    }
  }
  for (const c of ["layer", "role"] as const) {
    const column = city[c];
    const entries = c === "layer" ? city.layerInfo?.layers : city.layerInfo?.roles;
    if (!column || column.length !== n) continue;
    if (!entries) {
      problems.push(`column ${c} needs layerInfo`);
      continue;
    }
    // The low five bits are the entry plus one (`classRef` in lens-layers.ts).
    for (let i = 0; i < n; i++) {
      if ((column[i]! & 0x1f) > entries.length) {
        problems.push(`node ${i}: ${c} entry out of range`);
        break;
      }
    }
  }
  if (city.relations) problems.push(...checkRelations(city.relations, n));
  if (problems.length > 0) return problems;
  if (n === 0) return ["package has no nodes"];
  if (city.kind[0] !== NodeKind.Land || city.parent[0] !== -1) problems.push("node 0 must be the land with parent -1");
  if (city.subtreeEnd[0] !== n) problems.push("subtree of the land must cover all nodes");

  for (let i = 1; i < n; i++) {
    const p = city.parent[i]!;
    if (p < 0 || p >= i) {
      problems.push(`node ${i}: parent ${p} must come before it`);
      continue;
    }
    if (i >= city.subtreeEnd[p]!) problems.push(`node ${i}: outside the subtree of its parent ${p}`);
    if (city.subtreeEnd[i]! <= i || city.subtreeEnd[i]! > city.subtreeEnd[p]!) problems.push(`node ${i}: bad subtreeEnd`);
    const k = city.kind[i]!;
    const pk = city.kind[p]!;
    // Regions and districts may nest; otherwise each level must be deeper than its parent.
    if (k < pk || (k === pk && k !== NodeKind.Region && k !== NodeKind.District)) {
      problems.push(`node ${i}: kind ${k} not allowed below parent kind ${pk}`);
    }
    if (city.kind[p] === NodeKind.Building) problems.push(`node ${i}: buildings have no children`);
    const [x, z, w, d] = lotOf(city, i);
    const [px, pz, pw, pd] = lotOf(city, p);
    if (w < 0 || d < 0) problems.push(`node ${i}: negative lot size`);
    if (x < px - epsilon || z < pz - epsilon || x + w > px + pw + epsilon || z + d > pz + pd + epsilon) {
      problems.push(`node ${i}: lot not inside parent ${p}`);
    }
    if (city.idRef[i]! >= city.strings.length || city.labelRef[i]! >= city.strings.length) {
      problems.push(`node ${i}: string reference out of range`);
    }
    if (city.color[i]! >= city.palette.length && city.palette.length > 0) problems.push(`node ${i}: colour out of palette`);
  }
  problems.push(...checkLandscape(city, epsilon));
  problems.push(...checkAbroad(city));
  return problems;
}

/**
 * The relations of a package: a CSR over the nodes with every index in range, pairs, quintuples and triples whole.
 * A view reads them without further checks (`cityGraphFromColumns` refuses relations that fail here).
 */
export function checkRelations(r: CityRelations, n: number): string[] {
  const problems: string[] = [];
  const m = r.from.length;
  if (r.start.length !== n + 1) problems.push(`relations: start has length ${r.start.length}, expected ${n + 1}`);
  else {
    if (r.start[0] !== 0 || r.start[n] !== m) problems.push("relations: start must run from 0 to the number of relations");
    for (let i = 0; i < n; i++) {
      if (r.start[i + 1]! < r.start[i]!) {
        problems.push(`relations: start falls at node ${i}`);
        break;
      }
    }
  }
  if (r.bits.length !== m || r.locations.length !== m) problems.push("relations: from, bits and locations must have one entry per relation");
  for (let k = 0; k < m; k++) {
    if (r.from[k]! >= n) {
      problems.push(`relations: relation ${k} comes from node ${r.from[k]} out of range`);
      break;
    }
  }
  if (r.outer.length % 2 !== 0 || r.outer.some((v) => v >= n)) problems.push("relations: outer must hold pairs of nodes in range");
  if (r.cities.length % 5 !== 0) problems.push("relations: cities must hold five numbers per relation");
  else for (let k = 0; k < r.cities.length; k += 5) if (r.cities[k]! >= n || r.cities[k + 1]! >= n || r.cities[k + 4]! > 2) problems.push(`relations: city relation ${k / 5} out of range`);
  if (r.ranks.length % 3 !== 0) problems.push("relations: ranks must hold triples");
  else for (let k = 0; k < r.ranks.length; k += 3) if (r.ranks[k]! < 0 || r.ranks[k]! >= n) problems.push(`relations: rank ${k / 3} names node ${r.ranks[k]} out of range`);
  return problems.slice(0, 8);
}

/**
 * The land beyond the solution: harbour and countries outside the land and not east of it, passes in the mountains,
 * roads and their ends inside the land, indices in range.
 */
function checkAbroad(city: CityPackage): string[] {
  const a = city.abroad;
  if (!a) return [];
  const problems: string[] = [];
  const n = city.nodeCount;
  const [lx, lz, lw, ld] = lotOf(city, 0);
  const finite = (...v: number[]) => v.every(Number.isFinite);
  const outside = (r: { x: number; z: number; w: number; d: number }) => r.x + r.w <= lx || r.z + r.d <= lz || r.x >= lx + lw || r.z >= lz + ld;
  const notEast = (r: { x: number; w: number }) => r.x + r.w <= lx + lw;
  const inLand = (x: number, z: number) => x >= lx && z >= lz && x <= lx + lw && z <= lz + ld;
  const nodes = (list: unknown, where: string) => {
    if (!Array.isArray(list) || !list.every((i) => Number.isInteger(i) && i >= 0 && i < n)) problems.push(`${where}: nodes out of range`);
  };
  if (a.harbour) {
    const h = a.harbour;
    if (!finite(h.x, h.z, h.w, h.d) || h.w <= 0 || h.d <= 0) problems.push("abroad: harbour has no size");
    else if (!outside(h) || !notEast(h)) problems.push("abroad: harbour not beside the land");
  }
  for (const [k, p] of (a.packages ?? []).entries()) {
    if (!finite(p.x, p.z, p.w, p.d) || p.w <= 0 || p.d <= 0) problems.push(`abroad: package ${k} has no size`);
    else if (!a.harbour || p.x < a.harbour.x || p.z < a.harbour.z || p.x + p.w > a.harbour.x + a.harbour.w || p.z + p.d > a.harbour.z + a.harbour.d) problems.push(`abroad: package ${k} not in the harbour`);
    nodes(p.users, `abroad: package ${k}`);
  }
  for (const [k, c] of (a.countries ?? []).entries()) {
    if (!finite(c.x, c.z, c.w, c.d) || c.w <= 0 || c.d <= 0) problems.push(`abroad: country ${k} has no size`);
    else if (!outside(c) || !notEast(c)) problems.push(`abroad: country ${k} not beside the land`);
    if (!Array.isArray(c.gates) || !c.gates.every((g) => Number.isInteger(g) && g >= 0 && g < a.gates.length)) problems.push(`abroad: country ${k}: gates out of range`);
  }
  for (const [k, g] of (a.gates ?? []).entries()) {
    const p = g.pass;
    if (!p || !finite(p.x, p.z, p.w, p.d) || p.w <= 0 || p.d <= 0 || !inLand(p.x, p.z) || !inLand(p.x + p.w, p.z + p.d)) problems.push(`abroad: gate ${k}: pass not in the land`);
    if (!Array.isArray(g.outer) || g.outer.length < 2 || !g.outer.every((q) => Array.isArray(q) && finite(q[0]!, q[1]!) && q[0]! <= lx + lw)) problems.push(`abroad: gate ${k}: bad way beyond the pass`);
    if (g.country !== undefined && !(Number.isInteger(g.country) && g.country >= 0 && g.country < a.countries.length)) problems.push(`abroad: gate ${k}: country out of range`);
    nodes(g.users, `abroad: gate ${k}`);
  }
  for (const [k, r] of (a.roads ?? []).entries()) {
    if (!(Number.isInteger(r.from) && r.from > 0 && r.from < n) || !(Number.isInteger(r.gate) && r.gate >= 0 && r.gate < a.gates.length)) problems.push(`abroad: road ${k}: index out of range`);
    if (!Array.isArray(r.path) || r.path.length < 2 || !r.path.every((q) => Array.isArray(q) && finite(q[0]!, q[1]!) && inLand(q[0]!, q[1]!))) problems.push(`abroad: road ${k}: path not in the land`);
  }
  return problems;
}

/** Areas inside the land with a known node; crossings with known nodes and points inside the land. */
function checkLandscape(city: CityPackage, epsilon: number): string[] {
  const problems: string[] = [];
  const n = city.nodeCount;
  const [lx, lz, lw, ld] = lotOf(city, 0);
  const outside = (x: number, z: number, w = 0, d = 0) => x < lx - epsilon || z < lz - epsilon || x + w > lx + lw + epsilon || z + d > lz + ld + epsilon;
  const areas = city.areas;
  if (areas) {
    for (let k = 0; k < areas.length; k += 6) {
      if (!areas.subarray(k, k + 6).every(Number.isFinite)) {
        problems.push(`area ${k / 6}: not a number`);
        continue;
      }
      if (!Number.isInteger(areas[k]!) || areas[k]! < 1 || areas[k]! > 4) problems.push(`area ${k / 6}: unknown kind ${areas[k]}`);
      const node = areas[k + 1]!;
      if (!Number.isInteger(node) || node < 0 || node >= n) problems.push(`area ${k / 6}: node ${node} out of range`);
      if (areas[k + 4]! <= 0 || areas[k + 5]! <= 0 || outside(areas[k + 2]!, areas[k + 3]!, areas[k + 4]!, areas[k + 5]!)) problems.push(`area ${k / 6}: not inside the land`);
    }
  }
  const crossings = city.crossings;
  const path = city.crossingPath;
  if (crossings && path) {
    const points = path.length / 2;
    for (let k = 0; k < crossings.length; k += 10) {
      const c = k / 10;
      if (crossings[k]! < 1 || crossings[k]! > 4) problems.push(`crossing ${c}: unknown kind ${crossings[k]}`);
      for (const j of [2, 3, 6, 7]) if (crossings[k + j]! >= n) problems.push(`crossing ${c}: node ${crossings[k + j]} out of range`);
      const first = crossings[k + 8]!;
      const count = crossings[k + 9]!;
      if (count < 2 || first + count > points) {
        problems.push(`crossing ${c}: path out of range`);
        continue;
      }
      for (let i = first; i < first + count; i++) if (!Number.isFinite(path[i * 2]!) || !Number.isFinite(path[i * 2 + 1]!) || outside(path[i * 2]!, path[i * 2 + 1]!)) problems.push(`crossing ${c}: point ${i - first} not inside the land`);
    }
  }
  return problems;
}

export function lotOf(city: CityPackage, i: number): [number, number, number, number] {
  const o = i * 4;
  return [city.lot[o]!, city.lot[o + 1]!, city.lot[o + 2]!, city.lot[o + 3]!];
}

// ---------------------------------------------------------------------------------------------
// Transport encoding: JSON with base64 columns (little-endian). Works in Node and browsers.

/**
 * Columns of `CityPackage.relations` in transport, smaller than in memory (at 100,000 types and 616,000 relations
 * about 4 MB of base64 instead of 6.6):
 * - `relStart`: `start` as it is (Uint32).
 * - `relFrom`: `from` in three bytes per relation (little-endian), four when the package has 2^24 nodes or more; the
 *   width follows from the byte length over the number of relations.
 * - `relBits`: per relation the bits in the low four bits and the code locations up to 14 in the high four; 15 there
 *   means 15 or more, and `relHeavy` holds those as pairs (relation, code locations), Uint32. Lossless.
 * - `relOuter`, `relCities` (Uint32), `relRanks` (Int32) as they are.
 */
const RELATION_COLUMNS = ["relStart", "relFrom", "relBits", "relHeavy", "relOuter", "relCities", "relRanks"] as const;
type RelationColumn = (typeof RELATION_COLUMNS)[number];
/** Code locations a relation can carry in `relBits` itself; from here on they are in `relHeavy`. */
const LOCATIONS_INLINE = 15;

export type EncodedCityPackage = Omit<CityPackage, Column | ExtraColumn | "relations"> & { columns: Record<Column, string> & Partial<Record<ExtraColumn | RelationColumn, string>> };

function encodeRelations(r: CityRelations, nodeCount: number): Record<RelationColumn, ArrayBufferView> {
  const m = r.from.length;
  let from: ArrayBufferView = r.from;
  if (nodeCount < 1 << 24) {
    const packed = new Uint8Array(m * 3);
    for (let k = 0, o = 0; k < m; k++, o += 3) {
      const v = r.from[k]!;
      packed[o] = v & 255;
      packed[o + 1] = (v >>> 8) & 255;
      packed[o + 2] = (v >>> 16) & 255;
    }
    from = packed;
  }
  const bits = new Uint8Array(m);
  const heavy: number[] = [];
  for (let k = 0; k < m; k++) {
    const l = r.locations[k]!;
    bits[k] = (r.bits[k]! & 15) | (Math.min(l, LOCATIONS_INLINE) << 4);
    if (l >= LOCATIONS_INLINE) heavy.push(k, l);
  }
  return { relStart: r.start, relFrom: from, relBits: bits, relHeavy: Uint32Array.from(heavy), relOuter: r.outer, relCities: r.cities, relRanks: r.ranks };
}

function decodeRelations(bytes: (c: RelationColumn) => ArrayBuffer): CityRelations {
  const packedBits = new Uint8Array(bytes("relBits"));
  const m = packedBits.length;
  const fromBytes = new Uint8Array(bytes("relFrom"));
  let from: Uint32Array;
  if (m > 0 && fromBytes.length === m * 4) from = new Uint32Array(fromBytes.buffer, fromBytes.byteOffset, m);
  else {
    from = new Uint32Array(m);
    for (let k = 0, o = 0; k < m && o + 2 < fromBytes.length; k++, o += 3) from[k] = fromBytes[o]! | (fromBytes[o + 1]! << 8) | (fromBytes[o + 2]! << 16);
  }
  const bits = new Uint8Array(m);
  const locations = new Uint32Array(m);
  for (let k = 0; k < m; k++) {
    const b = packedBits[k]!;
    bits[k] = b & 15;
    locations[k] = b >>> 4;
  }
  const heavy = new Uint32Array(bytes("relHeavy"));
  for (let i = 0; i + 1 < heavy.length; i += 2) if (heavy[i]! < m) locations[heavy[i]!] = heavy[i + 1]!;
  return { start: new Uint32Array(bytes("relStart")), from, bits, locations, outer: new Uint32Array(bytes("relOuter")), cities: new Uint32Array(bytes("relCities")), ranks: new Int32Array(bytes("relRanks")) };
}

export function encodeCity(city: CityPackage): EncodedCityPackage {
  const { kind, parent, subtreeEnd, idRef, labelRef, lot, height, color, roof, flags, form, traits, fanIn, links, brownfields, plazas, projectKind, usage, usageWhy, areas, crossings, crossingPath, folded, complexity, cognitive, complexityMax, memberCount, fanOut, lines, layer, role, relations, ...rest } = city;
  const arrays = { kind, parent, subtreeEnd, idRef, labelRef, lot, height, color, roof, flags };
  const extras = { form, traits, fanIn, links, brownfields, plazas, projectKind, usage, usageWhy, areas, crossings, crossingPath, folded, complexity, cognitive, complexityMax, memberCount, fanOut, lines, layer, role };
  const encode = (a: { buffer: ArrayBufferLike; byteOffset: number; byteLength: number }) => toBase64(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  const columns = {} as EncodedCityPackage["columns"];
  for (const c of COLUMNS) columns[c] = encode(arrays[c]);
  for (const c of EXTRA_COLUMNS) {
    const column = extras[c];
    if (column) columns[c] = encode(column);
  }
  if (relations) {
    const r = encodeRelations(relations, city.nodeCount);
    for (const c of RELATION_COLUMNS) columns[c] = encode(r[c]);
  }
  return { ...rest, columns };
}

export function decodeCity(encoded: EncodedCityPackage): CityPackage {
  const { columns, ...rest } = encoded;
  const bytes = (c: Column | ExtraColumn | RelationColumn) => fromBase64(columns[c]!).buffer as ArrayBuffer;
  const city: CityPackage = {
    ...rest,
    kind: new Uint8Array(bytes("kind")),
    parent: new Int32Array(bytes("parent")),
    subtreeEnd: new Int32Array(bytes("subtreeEnd")),
    idRef: new Uint32Array(bytes("idRef")),
    labelRef: new Uint32Array(bytes("labelRef")),
    lot: new Float32Array(bytes("lot")),
    height: new Float32Array(bytes("height")),
    color: new Uint16Array(bytes("color")),
    roof: new Uint8Array(bytes("roof")),
    flags: new Uint8Array(bytes("flags")),
  };
  // Columns a newer layout adds; an older sender simply leaves them out.
  if (typeof columns.form === "string") city.form = new Uint8Array(bytes("form"));
  if (typeof columns.traits === "string") city.traits = new Uint8Array(bytes("traits"));
  if (typeof columns.fanIn === "string") city.fanIn = new Uint16Array(bytes("fanIn"));
  if (typeof columns.links === "string") city.links = new Uint32Array(bytes("links"));
  if (typeof columns.brownfields === "string") city.brownfields = new Float32Array(bytes("brownfields"));
  if (typeof columns.plazas === "string") city.plazas = new Float32Array(bytes("plazas"));
  if (typeof columns.projectKind === "string") city.projectKind = new Uint8Array(bytes("projectKind"));
  if (typeof columns.usage === "string") city.usage = new Uint8Array(bytes("usage"));
  if (typeof columns.usageWhy === "string") city.usageWhy = new Uint16Array(bytes("usageWhy"));
  if (typeof columns.areas === "string") city.areas = new Float32Array(bytes("areas"));
  if (typeof columns.crossings === "string") city.crossings = new Uint32Array(bytes("crossings"));
  if (typeof columns.crossingPath === "string") city.crossingPath = new Float32Array(bytes("crossingPath"));
  if (typeof columns.folded === "string") city.folded = new Uint32Array(bytes("folded"));
  for (const c of ["complexity", "cognitive", "complexityMax", "memberCount", "fanOut", "lines"] as const) if (typeof columns[c] === "string") city[c] = new Uint16Array(bytes(c));
  if (typeof columns.layer === "string") city.layer = new Uint8Array(bytes("layer"));
  if (typeof columns.role === "string") city.role = new Uint8Array(bytes("role"));
  // All columns of the relations or none: a package with some of them is not one this version wrote.
  if (RELATION_COLUMNS.every((c) => typeof columns[c] === "string")) city.relations = decodeRelations(bytes);
  return city;
}

/**
 * A typed array as base64, little-endian, the way the columns of the package travel: for data that comes beside the
 * package, per node in the same order (the history of the lens Hotspots, `lens-hotspots.ts`).
 */
export function columnToBase64(a: { buffer: ArrayBufferLike; byteOffset: number; byteLength: number }): string {
  return toBase64(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
}

/** The bytes of a column written by `columnToBase64`, in a buffer of their own (so any typed array can view them). */
export function base64ToBytes(text: string): Uint8Array {
  return fromBase64(text);
}

const BASE64 = Uint8Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/", (c) => c.charCodeAt(0));
const PAD = 61; // "="
let ascii: { decode(input: Uint8Array): string } | null = null;

/**
 * Standard base64 with padding, the text `btoa` gives. The characters are written as bytes and read as one string
 * (`TextDecoder`; pure ASCII), some twenty times faster than building a binary string for `btoa` (the columns of a
 * large city are some megabytes). Without `TextDecoder`, through `btoa` in chunks.
 */
function toBase64(bytes: Uint8Array): string {
  if (typeof TextDecoder === "undefined") {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x2000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x2000) as unknown as number[]);
    return btoa(binary);
  }
  const n = bytes.length;
  const out = new Uint8Array(Math.ceil(n / 3) * 4);
  let o = 0;
  let i = 0;
  for (; i + 2 < n; i += 3) {
    const v = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out[o++] = BASE64[v >>> 18]!;
    out[o++] = BASE64[(v >>> 12) & 63]!;
    out[o++] = BASE64[(v >>> 6) & 63]!;
    out[o++] = BASE64[v & 63]!;
  }
  if (i < n) {
    const two = i + 1 < n;
    const v = (bytes[i]! << 16) | (two ? bytes[i + 1]! << 8 : 0);
    out[o++] = BASE64[v >>> 18]!;
    out[o++] = BASE64[(v >>> 12) & 63]!;
    out[o++] = two ? BASE64[(v >>> 6) & 63]! : PAD;
    out[o++] = PAD;
  }
  ascii ??= new TextDecoder();
  return ascii.decode(out);
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
