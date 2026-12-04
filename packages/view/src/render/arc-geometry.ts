/**
 * Shape of the arcs: curved, higher the further they reach, bundled along the hierarchy.
 * Pure geometry on typed arrays, no GPU; `three/arcs.ts` only uploads what `buildArcMesh` returns.
 *
 * How an arc is routed (hierarchical edge bundling after Holten, in three dimensions):
 *
 * 1. **Ends touch what they belong to.** At a building the arc attaches at its highest point (roof, lantern or
 *    spire, `roofTop`) and first rises straight up for a few metres: that stem belongs to the building, the
 *    bundle begins above it. An end that stands for a whole district or city stands on the ground at the border
 *    of its plate, on the side that faces the other end, like a road that enters a town. A short plug marks
 *    every such end, so even the thin end of a tapered arc is seen to arrive somewhere.
 * 2. Between the ends the arc is drawn towards **hubs**: the points above the districts and cities on the way
 *    up from the source to the common ancestor and down again to the target. Arcs that share a district or a
 *    city share its hub, so they run together as one strand instead of crossing the land one by one.
 *    Per side at most two hubs are used: the innermost district and the outermost node below the common
 *    ancestor (the city for arcs between cities). Regions and the land are never hubs.
 * 3. The bundling strength decides how far the route leaves the straight line. If the way over the hubs
 *    would be a long detour (two neighbours across a district border), the strength drops, so short
 *    relations stay short.
 * 4. Height follows an arch over the ground distance: steep at both ends, flat on top, apex growing with the
 *    span. Along the way the arc clears the roofs that really lie below it (`roofBelow`), not the tallest roof
 *    of the district: a low house next to a tower keeps a low arc unless the arc runs over the tower.
 * 5. The control points are smoothed with a cubic B-spline and sampled into a ribbon.
 *
 * Arcs between the same two nodes (several kinds, or both directions) get lanes side by side. At a building
 * the lanes meet in one point; at the border of a district or city they stay apart, so the strands of a thick
 * bundle can still be told apart where they arrive.
 *
 * An end may attach to the side of its building at a given height instead of at the roof (`fromHeight`,
 * `toHeight`): the relations of one member start at its floor in the opened building. The arc leaves
 * the facade that faces its other end and rises from there like any other.
 */

import { NodeKind } from "@codecivitas/core";
import { roofTop } from "./building-shape.js";
import type { CityIndex } from "./city-index.js";
import { arcWidthAt } from "./arc-style.js";
import { facadePoint } from "./cutaway.js";
import type { Vec3 } from "./math.js";

export const ARC_SEGMENTS = 48;
export const DEFAULT_BUNDLING = 0.82;

/** Gap between the top of a building and the arc that starts there. */
export const ROOF_GAP = 0.15;
/** Height of an end that stands on the ground at the border of a district or city. */
export const GROUND_END = 0.4;
/** Gap between a facade and the arc that starts at a floor. */
const FACADE_GAP = 0.3;
/** Height above the roofs of a district or city at which labels for a grouped end are placed. */
const GROUP_GAP = 4;
/** An arc stays this far above the roofs below its route. */
const CLEAR_GAP = 2.5;
/** The stem: an arc first rises straight up by 5 % of its reach, at least and at most this many metres. */
const STEM_MIN = 1.5;
const STEM_MAX = 6;
/** The plug at an end: this far below and above the end point, and wider than the arc by this factor and pixels. */
const PLUG_BELOW = 0.12;
const PLUG_ABOVE = 0.85;
const PLUG_WIDTH = 1.5;
const PLUG_EXTRA_PX = 2.5;
/** Routes up to this many times the straight distance are bundled fully, … */
const DETOUR_FREE = 1.5;
/** … from this factor on only with `DETOUR_MIN_SHARE` of the strength. */
const DETOUR_MAX = 3.2;
const DETOUR_MIN_SHARE = 0.3;
/** A route is refined until no piece is longer than this share of its length. */
const MAX_PIECE = 1 / 6;

/** What `buildArcMesh` needs to know about one arc. */
export interface ArcStroke {
  /** Node indices into the city package; the arc points from `from` (dependant) to `to` (dependency). */
  from: number;
  to: number;
  /** Width at the source in CSS pixels. */
  width: number;
  dashed: boolean;
  /**
   * Dots instead of a solid or dashed line, a pattern of its own (lens Path: a dispatch step from an interface to a
   * type that implements it). Wins over `dashed`.
   */
  dotted?: boolean;
  /** The ribbon keeps its width from end to end: no direction (`RenderArc.even`). */
  even?: boolean;
  /** Bytes. */
  color: readonly [number, number, number];
  /** 0..1 */
  opacity: number;
  /** Order of the lanes between the same two nodes (for example the kind). */
  lane?: number;
  /** Metres above the ground at which the arc attaches to the side of the building at this end; missing = roof. */
  fromHeight?: number;
  toHeight?: number;
}

/** Heights at which the ends of an arc attach to their buildings; see `ArcStroke`. */
export interface ArcEnds {
  from?: number | undefined;
  to?: number | undefined;
}

/**
 * Vertex data of all arcs as one indexed triangle list: two vertices per sample, left and right. After the arcs
 * come the plugs, four vertices each.
 */
export interface ArcMesh {
  arcCount: number;
  /** Plugs at the ends that touch a roof or the ground. */
  plugCount: number;
  vertexCount: number;
  /** Centre line, 3 floats per vertex. */
  position: Float32Array;
  /** Unit direction of travel, 3 floats per vertex. */
  tangent: Float32Array;
  /** 4 floats per vertex: side (-1 or 1), position along the arc (0 source .. 1 target), metres from the source, width in pixels. */
  params: Float32Array;
  /** 2 floats per vertex: pattern (0 solid, 1 dashed, 2 dotted), length of the arc in metres. */
  style: Float32Array;
  /** 4 bytes per vertex: red, green, blue, opacity. */
  color: Uint8Array;
  index: Uint32Array;
}

/**
 * Where a label for a node at the end of arcs is placed: just above the top of a building, above the roofs of a
 * district or city. (The arcs themselves end at `arcEnd`.)
 */
export function arcAnchor(index: CityIndex, node: number): Vec3 {
  const { city } = index;
  const o = node * 4;
  const y = city.kind[node] === NodeKind.Building ? roofTop(city, node) + ROOF_GAP : index.subtreeHeight[node]! + GROUP_GAP;
  return [city.lot[o]! + city.lot[o + 2]! / 2, y, city.lot[o + 1]! + city.lot[o + 3]! / 2];
}

/**
 * Where an arc attaches to a node: the highest point of a building; for a district or city the point on the
 * border of its plate that faces the ground point (`towardsX`, `towardsZ`), just above the ground.
 */
export function arcEnd(index: CityIndex, node: number, towardsX: number, towardsZ: number): Vec3 {
  const { city } = index;
  const o = node * 4;
  if (city.kind[node] === NodeKind.Building) return [city.lot[o]! + city.lot[o + 2]! / 2, roofTop(city, node) + ROOF_GAP, city.lot[o + 1]! + city.lot[o + 3]! / 2];
  return facadePoint(city.lot, o, GROUND_END, towardsX, towardsZ);
}

/** Height of the stem of an arc that reaches `span` metres over the ground. */
export function arcStem(span: number): number {
  return Math.min(Math.min(STEM_MAX, Math.max(STEM_MIN, 0.05 * span)), 0.6 * arcApex(span));
}

// --- roofs below a route -----------------------------------------------------------------------------------------

/** Coarse height field of the roofs: per cell the highest point of the buildings on it or right next to it. */
export interface RoofGrid {
  x0: number;
  z0: number;
  cell: number;
  nx: number;
  nz: number;
  top: Float32Array;
}

/** Buildings count for cells within this distance of their lot, so an arc also keeps away from walls. */
const ROOF_REACH = 2;
const roofGrids = new WeakMap<CityIndex, RoofGrid>();

/** The height field of a city, built on first use. */
export function roofGrid(index: CityIndex): RoofGrid {
  let grid = roofGrids.get(index);
  if (grid) return grid;
  const { city } = index;
  const x0 = city.lot[0] ?? 0;
  const z0 = city.lot[1] ?? 0;
  const w = Math.max(1, city.lot[2] ?? 1);
  const d = Math.max(1, city.lot[3] ?? 1);
  const cell = Math.max(6, Math.max(w, d) / 512);
  const nx = Math.max(1, Math.ceil(w / cell));
  const nz = Math.max(1, Math.ceil(d / cell));
  const top = new Float32Array(nx * nz);
  for (let j = 0; j < index.buildingCount; j++) {
    const i = index.order[j]!;
    const o = i * 4;
    const h = roofTop(city, i);
    const ax = Math.max(0, Math.floor((city.lot[o]! - ROOF_REACH - x0) / cell));
    const az = Math.max(0, Math.floor((city.lot[o + 1]! - ROOF_REACH - z0) / cell));
    const ex = Math.min(nx - 1, Math.floor((city.lot[o]! + city.lot[o + 2]! + ROOF_REACH - x0) / cell));
    const ez = Math.min(nz - 1, Math.floor((city.lot[o + 1]! + city.lot[o + 3]! + ROOF_REACH - z0) / cell));
    for (let z = az; z <= ez; z++) for (let x = ax; x <= ex; x++) if (h > top[z * nx + x]!) top[z * nx + x] = h;
  }
  grid = { x0, z0, cell, nx, nz, top };
  roofGrids.set(index, grid);
  return grid;
}

/** Highest point of the buildings at or right next to a ground point; 0 over open ground. */
export function roofBelow(grid: RoofGrid, x: number, z: number): number {
  const cx = Math.floor((x - grid.x0) / grid.cell);
  const cz = Math.floor((z - grid.z0) / grid.cell);
  if (cx < 0 || cz < 0 || cx >= grid.nx || cz >= grid.nz) return 0;
  return grid.top[cz * grid.nx + cx]!;
}

// --- route -----------------------------------------------------------------------------------------------------

/** Lowest node whose subtree holds both nodes. */
export function commonAncestor(index: CityIndex, a: number, b: number): number {
  const { parent, subtreeEnd } = index.city;
  let i = a;
  while (i > 0 && !(i <= b && b < subtreeEnd[i]!)) i = parent[i]!;
  return Math.max(0, i);
}

/**
 * The hubs an arc from `from` to `to` is drawn towards, in order of travel: up to two on the way up from the
 * source, up to two on the way down to the target. Empty for two nodes with the same parent.
 */
export function bundleHubs(index: CityIndex, from: number, to: number): number[] {
  const { parent, kind } = index.city;
  const top = commonAncestor(index, from, to);
  const side = (node: number): number[] => {
    const chain: number[] = [];
    if (node === top) return chain;
    for (let i = parent[node]!; i > 0 && i !== top; i = parent[i]!) {
      if (kind[i] === NodeKind.District || kind[i] === NodeKind.City) chain.push(i);
    }
    return chain.length > 2 ? [chain[0]!, chain[chain.length - 1]!] : chain;
  };
  return [...side(from), ...side(to).reverse()];
}

/** Height of the apex above the ends for a ground distance: short arcs are steep, long ones stay flat. */
export function arcApex(span: number): number {
  return 2.2 * Math.pow(Math.max(1, span), 0.62);
}

/** Profile of the arch over the normalised ground distance s: 0 at both ends, 1 in the middle, flat on top. */
function arch(s: number): number {
  return Math.pow(Math.max(0, 4 * s * (1 - s)), 0.6);
}

/** Distance between two lanes of the same pair of nodes, in metres. */
export function laneSpacing(span: number): number {
  return Math.min(6, Math.max(0.5, 0.014 * span));
}

function centreOf(index: CityIndex, node: number): [number, number] {
  const o = node * 4;
  return [index.city.lot[o]! + index.city.lot[o + 2]! / 2, index.city.lot[o + 1]! + index.city.lot[o + 3]! / 2];
}

/**
 * Control points of one arc as flat x, y, z triples, source first. `lane` moves the arc sideways
 * (0 = centre, ±1 = one lane) so several arcs between the same nodes do not cover each other.
 *
 * The first and the last point are the ends (`arcEnd`, or a point on a facade). An end at a roof or on the ground
 * is followed by the top of its stem, straight above it.
 */
export function arcControlPoints(index: CityIndex, from: number, to: number, lane = 0, bundling = DEFAULT_BUNDLING, ends: ArcEnds = {}): number[] {
  const [fromX, fromZ] = centreOf(index, from);
  const [toX, toZ] = centreOf(index, to);
  const facadeA = floorAnchor(index, from, ends.from, toX, toZ);
  const facadeB = floorAnchor(index, to, ends.to, fromX, fromZ);
  const a = facadeA ?? arcEnd(index, from, toX, toZ);
  const b = facadeB ?? arcEnd(index, to, fromX, fromZ);
  const hubs = bundleHubs(index, from, to);
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  const chord = Math.hypot(dx, dz);
  const span = Math.max(1, chord);

  // Route on the ground: source, hubs, target.
  const n = hubs.length + 1;
  const xs = [a[0]];
  const zs = [a[2]];
  for (const hub of hubs) {
    const [hx, hz] = centreOf(index, hub);
    xs.push(hx);
    zs.push(hz);
  }
  xs.push(b[0]);
  zs.push(b[2]);

  if (hubs.length > 0) {
    let length = 0;
    for (let i = 1; i <= n; i++) length += Math.hypot(xs[i]! - xs[i - 1]!, zs[i]! - zs[i - 1]!);
    const detour = length / span;
    const share = Math.min(1, Math.max(DETOUR_MIN_SHARE, (DETOUR_MAX - detour) / (DETOUR_MAX - DETOUR_FREE)));
    const beta = Math.min(1, Math.max(0, bundling)) * share;
    for (let i = 1; i < n; i++) {
      const f = i / n;
      xs[i] = beta * xs[i]! + (1 - beta) * (a[0] + f * dx);
      zs[i] = beta * zs[i]! + (1 - beta) * (a[2] + f * dz);
    }
  }

  // Refine the route so that every piece is short enough to carry the arch.
  const px: number[] = [];
  const pz: number[] = [];
  const ps: number[] = [];
  let total = 0;
  for (let i = 1; i <= n; i++) total += Math.hypot(xs[i]! - xs[i - 1]!, zs[i]! - zs[i - 1]!);
  total = Math.max(total, 1e-6);
  let walked = 0;
  for (let i = 0; i < n; i++) {
    const length = Math.hypot(xs[i + 1]! - xs[i]!, zs[i + 1]! - zs[i]!);
    const pieces = Math.max(1, Math.ceil(length / (total * MAX_PIECE) - 1e-9));
    for (let k = 0; k < pieces; k++) {
      const f = k / pieces;
      px.push(xs[i]! + (xs[i + 1]! - xs[i]!) * f);
      pz.push(zs[i]! + (zs[i + 1]! - zs[i]!) * f);
      ps.push((walked + length * f) / total);
    }
    walked += length;
  }
  px.push(b[0]);
  pz.push(b[2]);
  ps.push(1);
  // A route without length (both ends above the same spot) still needs a middle to rise to.
  if (px.length === 2) {
    px.splice(1, 0, (a[0] + b[0]) / 2);
    pz.splice(1, 0, (a[2] + b[2]) / 2);
    ps.splice(1, 0, 0.5);
  }

  // Lanes lie across the straight line; the same side for both directions between two nodes.
  const flip = from > to ? -1 : 1;
  const nx = chord > 1e-6 ? (-dz / chord) * flip : 1;
  const nz = chord > 1e-6 ? (dx / chord) * flip : 0;
  const shift = lane * laneSpacing(span);
  const apex = arcApex(span);
  const stem = arcStem(span);
  const roofs = roofGrid(index);

  const kind = index.city.kind;
  const openStart = kind[from] !== NodeKind.Building ? 1 : 0;
  const openEnd = kind[to] !== NodeKind.Building ? 1 : 0;
  const last = px.length - 1;
  const qx: number[] = [];
  const qy: number[] = [];
  const qz: number[] = [];
  /** How far each point has to rise above the arch to clear the roofs below it. */
  const lift: number[] = [];
  for (let i = 0; i <= last; i++) {
    const s = ps[i]!;
    const inner = i > 0 && i < last;
    // Lanes are fully apart in the middle and close towards an end that is a single building.
    const spread = Math.min(1, 6 * s * (1 - s));
    const sideways = shift * Math.max(spread, s < 0.5 ? openStart : openEnd);
    const x = px[i]! + nx * sideways;
    const z = pz[i]! + nz * sideways;
    const base = a[1] + (b[1] - a[1]) * s;
    const y = inner ? base + apex * arch(s) : base;
    qx.push(x);
    qy.push(y);
    qz.push(z);
    lift.push(inner ? Math.max(0, roofBelow(roofs, x, z) + CLEAR_GAP - y) : 0);
  }
  const out: number[] = [];
  for (let i = 0; i <= last; i++) {
    // A rise over a roof is shared with the neighbours, so the arc swings over it instead of making a kink. The
    // spline cuts corners, hence a little more than needed.
    const shared = Math.max(lift[i]!, 0.6 * Math.max(i > 1 ? lift[i - 1]! : 0, i < last - 1 ? lift[i + 1]! : 0));
    const y = qy[i]! + (i > 0 && i < last ? shared * 1.25 : 0);
    if (i === last && !facadeB) out.push(qx[i]!, b[1] + stem, qz[i]!);
    out.push(qx[i]!, y, qz[i]!);
    if (i === 0 && !facadeA) out.push(qx[i]!, a[1] + stem, qz[i]!);
  }
  return out;
}

/** Where an arc attaches to the side of a building at a height, facing a ground point; null for a roof end. */
function floorAnchor(index: CityIndex, node: number, height: number | undefined, towardsX: number, towardsZ: number): Vec3 | null {
  const { city } = index;
  if (height === undefined || !Number.isFinite(height) || city.kind[node] !== NodeKind.Building) return null;
  const y = Math.min(Math.max(0, height), city.height[node]!);
  return facadePoint(city.lot, node * 4, y, towardsX, towardsZ, FACADE_GAP);
}

/**
 * Samples the clamped uniform cubic B-spline over the control points at `segments + 1` positions and
 * writes x, y, z triples into `out` from `offset` on. The curve starts and ends at the first and last point.
 */
export function sampleArc(control: ArrayLike<number>, segments: number, out: Float32Array | Float64Array | number[], offset = 0): void {
  const count = control.length / 3;
  // Ends count three times, which pins the curve to them.
  const at = (i: number, axis: number): number => control[Math.min(count - 1, Math.max(0, i - 2)) * 3 + axis]!;
  const spans = count + 1;
  for (let k = 0; k <= segments; k++) {
    const t = (k / segments) * spans;
    const span = Math.min(spans - 1, Math.floor(t));
    const u = t - span;
    const u2 = u * u;
    const u3 = u2 * u;
    const b0 = (1 - 3 * u + 3 * u2 - u3) / 6;
    const b1 = (3 * u3 - 6 * u2 + 4) / 6;
    const b2 = (-3 * u3 + 3 * u2 + 3 * u + 1) / 6;
    const b3 = u3 / 6;
    for (let axis = 0; axis < 3; axis++) {
      out[offset + k * 3 + axis] = b0 * at(span, axis) + b1 * at(span + 1, axis) + b2 * at(span + 2, axis) + b3 * at(span + 3, axis);
    }
  }
}

/**
 * Lane per arc: arcs between the same two nodes are spread around the centre, ordered by direction and
 * then by `lane` of the stroke. A single arc between two nodes gets lane 0.
 */
export function assignLanes(strokes: ReadonlyArray<Pick<ArcStroke, "from" | "to" | "lane">>, nodeCount: number): Float32Array {
  const lanes = new Float32Array(strokes.length);
  const groups = new Map<number, number[]>();
  strokes.forEach((s, i) => {
    const key = Math.min(s.from, s.to) * nodeCount + Math.max(s.from, s.to);
    const list = groups.get(key);
    if (list) list.push(i);
    else groups.set(key, [i]);
  });
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const forward = (i: number) => (strokes[i]!.from < strokes[i]!.to ? 0 : 1);
    list.sort((x, y) => forward(x) - forward(y) || (strokes[x]!.lane ?? 0) - (strokes[y]!.lane ?? 0) || x - y);
    list.forEach((i, k) => (lanes[i] = k - (list.length - 1) / 2));
  }
  return lanes;
}

export interface ArcMeshOptions {
  segments?: number;
  bundling?: number;
}

/** True if the arc attaches to the side of the building at this end (a floor), not at its top or on the ground. */
function atFacade(index: CityIndex, node: number, height: number | undefined): boolean {
  return height !== undefined && Number.isFinite(height) && index.city.kind[node] === NodeKind.Building;
}

/** Vertex data for all arcs. Arcs whose ends are missing or identical are left out. */
export function buildArcMesh(index: CityIndex, strokes: ReadonlyArray<ArcStroke>, options: ArcMeshOptions = {}): ArcMesh {
  const segments = Math.max(2, Math.floor(options.segments ?? ARC_SEGMENTS));
  const bundling = options.bundling ?? DEFAULT_BUNDLING;
  const nodes = index.city.nodeCount;
  const valid = strokes.filter((s) => s.from >= 0 && s.to >= 0 && s.from < nodes && s.to < nodes && s.from !== s.to);
  const lanes = assignLanes(valid, nodes);
  let plugCount = 0;
  for (const s of valid) plugCount += (atFacade(index, s.from, s.fromHeight) ? 0 : 1) + (atFacade(index, s.to, s.toHeight) ? 0 : 1);

  const perArc = (segments + 1) * 2;
  const arcVertices = valid.length * perArc;
  const vertexCount = arcVertices + plugCount * 4;
  const mesh: ArcMesh = {
    arcCount: valid.length,
    plugCount,
    vertexCount,
    position: new Float32Array(vertexCount * 3),
    tangent: new Float32Array(vertexCount * 3),
    params: new Float32Array(vertexCount * 4),
    style: new Float32Array(vertexCount * 2),
    color: new Uint8Array(vertexCount * 4),
    index: new Uint32Array(valid.length * segments * 6 + plugCount * 6),
  };
  const points = new Float64Array((segments + 1) * 3);
  const along = new Float64Array(segments + 1);
  let plug = 0;

  valid.forEach((stroke, arc) => {
    sampleArc(arcControlPoints(index, stroke.from, stroke.to, lanes[arc]!, bundling, { from: stroke.fromHeight, to: stroke.toHeight }), segments, points);
    along[0] = 0;
    for (let k = 1; k <= segments; k++) {
      along[k] = along[k - 1]! + Math.hypot(points[k * 3]! - points[k * 3 - 3]!, points[k * 3 + 1]! - points[k * 3 - 2]!, points[k * 3 + 2]! - points[k * 3 - 1]!);
    }
    const length = Math.max(along[segments]!, 1e-6);
    const alpha = Math.round(Math.min(1, Math.max(0, stroke.opacity)) * 255);
    const first = arc * perArc;
    for (let k = 0; k <= segments; k++) {
      // Direction of travel from the neighbours; the B-spline has no speed at its pinned ends.
      const p = Math.max(0, k - 1) * 3;
      const q = Math.min(segments, k + 1) * 3;
      let tx = points[q]! - points[p]!;
      let ty = points[q + 1]! - points[p + 1]!;
      let tz = points[q + 2]! - points[p + 2]!;
      const tl = Math.hypot(tx, ty, tz);
      if (tl > 1e-9) {
        tx /= tl;
        ty /= tl;
        tz /= tl;
      } else {
        tx = 0;
        ty = 1;
        tz = 0;
      }
      const t = along[k]! / length;
      const width = stroke.even ? stroke.width : arcWidthAt(stroke.width, t);
      for (let side = 0; side < 2; side++) {
        const v = first + k * 2 + side;
        mesh.position.set([points[k * 3]!, points[k * 3 + 1]!, points[k * 3 + 2]!], v * 3);
        mesh.tangent.set([tx, ty, tz], v * 3);
        mesh.params.set([side === 0 ? -1 : 1, t, along[k]!, width], v * 4);
        mesh.style.set([stroke.dotted ? 2 : stroke.dashed ? 1 : 0, length], v * 2);
        mesh.color.set([stroke.color[0], stroke.color[1], stroke.color[2], alpha], v * 4);
      }
    }
    for (let k = 0; k < segments; k++) {
      const v = first + k * 2;
      mesh.index.set([v, v + 1, v + 2, v + 2, v + 1, v + 3], (arc * segments + k) * 6);
    }

    // Plugs: a short upright piece at every end that touches a roof or the ground.
    for (const end of [0, 1] as const) {
      if (atFacade(index, end === 0 ? stroke.from : stroke.to, end === 0 ? stroke.fromHeight : stroke.toHeight)) continue;
      const o = end === 0 ? 0 : segments * 3;
      const width = (stroke.even ? stroke.width : arcWidthAt(stroke.width, end)) * PLUG_WIDTH + PLUG_EXTRA_PX;
      const first4 = arcVertices + plug * 4;
      for (let k = 0; k < 4; k++) {
        const v = first4 + k;
        mesh.position.set([points[o]!, points[o + 1]! + (k < 2 ? -PLUG_BELOW : PLUG_ABOVE), points[o + 2]!], v * 3);
        mesh.tangent.set([0, 1, 0], v * 3);
        mesh.params.set([k % 2 === 0 ? -1 : 1, end, end === 0 ? 0 : length, width], v * 4);
        mesh.style.set([0, length], v * 2);
        mesh.color.set([stroke.color[0], stroke.color[1], stroke.color[2], alpha], v * 4);
      }
      mesh.index.set([first4, first4 + 1, first4 + 2, first4 + 2, first4 + 1, first4 + 3], valid.length * segments * 6 + plug * 6);
      plug++;
    }
  });
  return mesh;
}
