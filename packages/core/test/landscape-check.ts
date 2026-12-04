import {
  cityCrossings,
  Crossing,
  crossingWidth,
  Landscape,
  landscapeAreas,
  LAYOUT,
  lotOf,
  NodeKind,
  type CityPackage,
} from "@codecivitas/core";

interface Box {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

const box = (city: CityPackage, i: number): Box => {
  const [x, z, w, d] = lotOf(city, i);
  return { x0: x, z0: z, x1: x + w, z1: z + d };
};
/** Overlap with positive area (touching is not overlapping). */
const overlaps = (a: Box, b: Box, gap = 0) => a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.z0 < b.z1 + gap && b.z0 < a.z1 + gap;
const within = (a: Box, b: Box) => a.x0 >= b.x0 && a.z0 >= b.z0 && a.x1 <= b.x1 && a.z1 <= b.z1;
const inSubtree = (city: CityPackage, root: number, i: number) => i >= root && i < city.subtreeEnd[root]!;

function childrenOf(city: CityPackage, p: number): number[] {
  const out: number[] = [];
  for (let c = p + 1; c < city.subtreeEnd[p]!; c = city.subtreeEnd[c]!) out.push(c);
  return out;
}

/**
 * Everything the landscape promises, as a list of problems (empty if fine):
 *
 * - A belt lies inside the parent of its node, outside its node and outside every sibling of its node.
 * - Mountains and coast lie in the pad of the land, outside all its children.
 * - A crossing connects two siblings (its sides) that hold its two cities; its kind follows from the sides; its path
 *   starts on the edge of the first side and leaves it straight, ends on the edge of the second and enters it
 *   straight, runs in axis-parallel segments inside the common parent (inside the mountains for the land), and keeps
 *   clear of every other child of that parent: it never leads through a third city or region. Its first segment
 *   crosses the belt of the first side, its last the belt of the second.
 */
export function landscapeProblems(city: CityPackage): string[] {
  const problems: string[] = [];
  const areas = landscapeAreas(city);
  const belts = new Map<number, Box[]>();
  const land = box(city, 0);
  const inner = { x0: land.x0 + LAYOUT.mountainWidth, z0: land.z0 + LAYOUT.mountainWidth, x1: land.x1 - LAYOUT.mountainWidth, z1: land.z1 - LAYOUT.mountainWidth };
  for (const [k, a] of areas.entries()) {
    const r = { x0: a.x, z0: a.z, x1: a.x + a.w, z1: a.z + a.d };
    if (a.kind === Landscape.Forest || a.kind === Landscape.Water) {
      const parent = city.parent[a.node]!;
      if (a.kind !== (city.kind[a.node] === NodeKind.Region ? Landscape.Water : Landscape.Forest)) problems.push(`area ${k}: wrong kind for node ${a.node}`);
      if (!within(r, box(city, parent))) problems.push(`area ${k}: belt of ${a.node} not inside its parent`);
      if (overlaps(r, box(city, a.node))) problems.push(`area ${k}: belt of ${a.node} covers its own lot`);
      for (const s of childrenOf(city, parent)) if (s !== a.node && overlaps(r, box(city, s))) problems.push(`area ${k}: belt of ${a.node} covers sibling ${s}`);
      const list = belts.get(a.node) ?? [];
      list.push(r);
      belts.set(a.node, list);
    } else {
      if (a.node !== 0 || !within(r, land)) problems.push(`area ${k}: mountains or coast not in the land`);
      if (overlaps(r, inner)) problems.push(`area ${k}: mountains or coast inside the land`);
    }
  }

  for (const [k, c] of cityCrossings(city).entries()) {
    const [sa, sb] = c.sides;
    const where = `crossing ${k} (${c.from} -> ${c.to})`;
    const parent = city.parent[sa]!;
    if (city.parent[sb] !== parent || sa === sb) {
      problems.push(`${where}: sides ${sa} and ${sb} are not siblings`);
      continue;
    }
    if (!inSubtree(city, sa, c.from) || !inSubtree(city, sb, c.to)) problems.push(`${where}: sides do not hold the two cities`);
    if (city.kind[c.from] !== NodeKind.City || city.kind[c.to] !== NodeKind.City) problems.push(`${where}: ends are not cities`);
    const expected = c.kind === Crossing.Footbridge ? Crossing.Footbridge : city.kind[sa] === NodeKind.City && city.kind[sb] === NodeKind.City ? Crossing.Road : null;
    if (expected !== null && c.kind !== expected) problems.push(`${where}: kind ${c.kind}, expected ${expected}`);
    if (expected === null && c.kind !== Crossing.Bridge && c.kind !== Crossing.Ferry) problems.push(`${where}: kind ${c.kind} over water`);
    // Full width by strength, narrower only where the way is too tight for it.
    if (c.kind !== Crossing.Footbridge && (c.width > crossingWidth(c.locations) || c.width < LAYOUT.crossingWidth || c.width % 2 !== 0)) problems.push(`${where}: width ${c.width}`);
    const hw = c.width / 2;
    const a = box(city, sa);
    const b = box(city, sb);
    const bounds = city.kind[parent] === NodeKind.Land ? inner : box(city, parent);
    const p = c.path;
    if (p.length < 2) {
      problems.push(`${where}: path has ${p.length} points`);
      continue;
    }
    const onEdge = (r: Box, [x, z]: [number, number]) =>
      ((z === r.z0 || z === r.z1) && x - hw >= r.x0 && x + hw <= r.x1) || ((x === r.x0 || x === r.x1) && z - hw >= r.z0 && z + hw <= r.z1);
    if (!onEdge(a, p[0]!)) problems.push(`${where}: does not start on the edge of side ${sa}`);
    if (!onEdge(b, p[p.length - 1]!)) problems.push(`${where}: does not end on the edge of side ${sb}`);
    const others = childrenOf(city, parent).filter((s) => s !== sa && s !== sb);
    for (let s = 0; s + 1 < p.length; s++) {
      const [x0, z0] = p[s]!;
      const [x1, z1] = p[s + 1]!;
      if ((x0 !== x1 && z0 !== z1) || (x0 === x1 && z0 === z1)) problems.push(`${where}: segment ${s} not axis-parallel or empty`);
      const r = { x0: Math.min(x0, x1) - hw, z0: Math.min(z0, z1) - hw, x1: Math.max(x0, x1) + hw, z1: Math.max(z0, z1) + hw };
      // The first and the last segment reach half their width into their side; everything else keeps clear of both.
      const body = { ...r };
      if (s === 0) {
        if (x0 === x1) z0 === a.z1 ? (body.z0 = z0) : (body.z1 = z0);
        else x0 === a.x1 ? (body.x0 = x0) : (body.x1 = x0);
      }
      if (s + 2 === p.length) {
        if (x0 === x1) z1 === b.z0 ? (body.z1 = z1) : (body.z0 = z1);
        else x1 === b.x0 ? (body.x1 = x1) : (body.x0 = x1);
      }
      if (!within(body, bounds)) problems.push(`${where}: segment ${s} leaves its group`);
      if (overlaps(body, a)) problems.push(`${where}: segment ${s} runs through side ${sa}`);
      if (overlaps(body, b)) problems.push(`${where}: segment ${s} runs through side ${sb}`);
      for (const o of others) if (overlaps(body, box(city, o))) problems.push(`${where}: segment ${s} runs through ${o}, a third side`);
      if (s === 0 && !(belts.get(sa) ?? []).some((belt) => overlaps(body, belt))) problems.push(`${where}: does not cross the belt of side ${sa}`);
      if (s + 2 === p.length && !(belts.get(sb) ?? []).some((belt) => overlaps(body, belt))) problems.push(`${where}: does not cross the belt of side ${sb}`);
    }
  }
  return problems;
}

/** How much of a crossing lies over water. */
export interface CrossingWater {
  /** Metres of the centre line inside the water belt of a region. */
  wet: number;
  /** The longest stretch of the centre line over water without land between. */
  longest: number;
  /** Metres of the centre line in all. */
  length: number;
  /** Metres of the centre line that run lengthwise in a strip of water: along a river, not across it. */
  along: number;
  /**
   * Metres where the deck runs lengthwise in a strip of water: an edge of the deck (half a metre inside it) lies in a
   * strip of the same direction. A way beside a river with its deck half in it counts, one that only touches it not.
   */
  deck: number;
  /** Metres of the centre line in the water of a region that holds neither of its two cities (a third region). */
  foreign: number;
}

/** For every crossing (in the order of `cityCrossings`), how much of its centre line runs over water; sampled per metre. */
export function crossingWater(city: CityPackage): CrossingWater[] {
  const water = landscapeAreas(city)
    .filter((a) => a.kind === Landscape.Water)
    .map((a) => ({ node: a.node, x0: a.x, z0: a.z, x1: a.x + a.w, z1: a.z + a.d, alongX: a.w >= a.d }));
  const holds = (n: number, i: number) => i >= n && i < city.subtreeEnd[n]!;
  const wetAt = (x: number, z: number) => water.filter((w) => x > w.x0 && x < w.x1 && z > w.z0 && z < w.z1);
  return cityCrossings(city).map((c) => {
    let wet = 0;
    let run = 0;
    let longest = 0;
    let length = 0;
    let along = 0;
    let deck = 0;
    let foreign = 0;
    const hw = c.width / 2 - 0.5;
    for (let s = 0; s + 1 < c.path.length; s++) {
      const [ax, az] = c.path[s]!;
      const [bx, bz] = c.path[s + 1]!;
      const l = Math.abs(bx - ax) + Math.abs(bz - az);
      length += l;
      const n = Math.max(1, Math.round(l));
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const x = ax + (bx - ax) * t;
        const z = az + (bz - az) * t;
        const strips = wetAt(x, z);
        const alongX = az === bz;
        const edges = alongX ? [wetAt(x, z - hw), wetAt(x, z + hw)] : [wetAt(x - hw, z), wetAt(x + hw, z)];
        if (edges.some((e) => e.some((w) => w.alongX === alongX))) deck += l / n;
        if (strips.length > 0) {
          wet += l / n;
          run += l / n;
          longest = Math.max(longest, run);
          if (strips.some((w) => w.alongX === (az === bz))) along += l / n;
          if (strips.some((w) => !holds(w.node, c.from) && !holds(w.node, c.to))) foreign += l / n;
        } else run = 0;
      }
    }
    return { wet, longest, length, along, deck, foreign };
  });
}
