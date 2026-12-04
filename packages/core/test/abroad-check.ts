import {
  ABROAD,
  Landscape,
  landscapeAreas,
  LAYOUT,
  lotOf,
  NodeKind,
  type AbroadRect,
  type CityPackage,
} from "@codecivitas/core";

interface Box {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

const fromRect = (r: AbroadRect): Box => ({ x0: r.x, z0: r.z, x1: r.x + r.w, z1: r.z + r.d });
const lot = (city: CityPackage, i: number): Box => {
  const [x, z, w, d] = lotOf(city, i);
  return { x0: x, z0: z, x1: x + w, z1: z + d };
};
/** Overlap with positive area (touching is not overlapping). */
const overlaps = (a: Box, b: Box, gap = 0) => a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.z0 < b.z1 + gap && b.z0 < a.z1 + gap;
const within = (a: Box, b: Box) => a.x0 >= b.x0 && a.z0 >= b.z0 && a.x1 <= b.x1 && a.z1 <= b.z1;
const area = (b: Box) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.z1 - b.z0);
const cut = (a: Box, b: Box): Box => ({ x0: Math.max(a.x0, b.x0), z0: Math.max(a.z0, b.z0), x1: Math.min(a.x1, b.x1), z1: Math.min(a.z1, b.z1) });

function childrenOf(city: CityPackage, p: number): number[] {
  const out: number[] = [];
  for (let c = p + 1; c < city.subtreeEnd[p]!; c = city.subtreeEnd[c]!) out.push(c);
  return out;
}

export interface AbroadCheck {
  problems: string[];
  /** Metres of road (centre line) that run over the water of a region that does not hold the city of the road. */
  foreignWater: number;
  /** Of those, the metres beyond the thickness of the belt: running along the water instead of crossing it. */
  alongWater: number;
  /** Metres of road in all. */
  length: number;
}

/**
 * Everything the land abroad promises, as a list of problems (empty if fine), and how much of the roads runs over
 * foreign water:
 *
 * - The harbour lies against the south edge of the land, outside it, within its width; every package lot inside the
 *   harbour, square, of a known size, apart from the others.
 * - A country lies beyond the valley in the north (within the width of the land) or the west (within its depth),
 *   never east of the land (the airport), apart from the other countries and the harbour; its plots inside it, apart.
 * - A pass lies in the mountains of its side, clear of the corners, apart from the other passes. The way beyond it
 *   starts at the outer end of the pass, runs axis-parallel outside the land, never east of it, and ends at the
 *   border of its country in front of its plot, without entering another country.
 * - A road starts on the edge of its city, ends at the inner end of its pass, runs axis-parallel inside the land and
 *   never through a city or region that does not hold its city (a third city), through the mountains only in its
 *   own pass, never through the coast. Every user of a crossing has a road, unless the package says it left it out.
 */
export function abroadProblems(city: CityPackage): AbroadCheck {
  const problems: string[] = [];
  const a = city.abroad;
  if (!a) return { problems, foreignWater: 0, alongWater: 0, length: 0 };
  const L = lot(city, 0);
  const m = Math.min(LAYOUT.mountainWidth, Math.floor((L.x1 - L.x0) / 2), Math.floor((L.z1 - L.z0) / 2));
  const { valley } = ABROAD;

  // --- harbour ------------------------------------------------------------------------------------------
  if (a.packages.length > 0 !== !!a.harbour) problems.push("harbour and packages come together");
  if (a.harbour) {
    const h = fromRect(a.harbour);
    if (h.z0 !== L.z1 || h.x0 < L.x0 || h.x1 > L.x1) problems.push("harbour not against the south edge of the land");
    const lots = a.packages.map((p) => fromRect(p));
    a.packages.forEach((p, k) => {
      if (p.w !== p.d || !(ABROAD.packageSizes as readonly number[]).includes(p.w)) problems.push(`package ${k}: size ${p.w} x ${p.d}`);
      if (!within(lots[k]!, h)) problems.push(`package ${k}: not in the harbour`);
      for (let j = 0; j < k; j++) if (overlaps(lots[k]!, lots[j]!, ABROAD.packageGap)) problems.push(`package ${k}: too close to package ${j}`);
    });
  }

  // --- countries and plots ------------------------------------------------------------------------------
  const countries = a.countries.map(fromRect);
  a.countries.forEach((c, k) => {
    const r = countries[k]!;
    if (c.side === "north" ? r.z1 > L.z0 - valley || r.x0 < L.x0 || r.x1 > L.x1 : r.x1 > L.x0 - valley || r.z0 < L.z0 || r.z1 > L.z1) problems.push(`country ${k}: not beyond the valley of its side`);
    if (r.x1 > L.x1) problems.push(`country ${k}: east of the land, where the airport is`);
    if (a.harbour && overlaps(r, fromRect(a.harbour))) problems.push(`country ${k}: on the harbour`);
    for (let j = 0; j < k; j++) if (overlaps(r, countries[j]!, ABROAD.countryGap)) problems.push(`country ${k}: too close to country ${j}`);
    const plots = c.gates.map((g) => a.gates[g]?.plot);
    plots.forEach((p, i) => {
      if (!p) return problems.push(`country ${k}: gate ${c.gates[i]} has no plot`);
      if (!within(fromRect(p), r)) problems.push(`country ${k}: plot ${i} outside`);
      for (let j = 0; j < i; j++) if (plots[j] && overlaps(fromRect(p), fromRect(plots[j]!))) problems.push(`country ${k}: plots ${i} and ${j} overlap`);
      if (a.gates[c.gates[i]!]!.country !== k) problems.push(`country ${k}: gate ${c.gates[i]} names another country`);
    });
  });

  // --- passes and the way beyond -----------------------------------------------------------------------
  const passes = a.gates.map((g) => fromRect(g.pass));
  a.gates.forEach((g, k) => {
    const p = passes[k]!;
    const north = g.side === "north";
    const inMountains = north ? p.z0 === L.z0 && p.z1 === L.z0 + m && p.x0 >= L.x0 + m && p.x1 <= L.x1 - m : p.x0 === L.x0 && p.x1 === L.x0 + m && p.z0 >= L.z0 + m && p.z1 <= L.z1 - m;
    if (!inMountains) problems.push(`gate ${k}: pass not in the mountains of its side`);
    for (let j = 0; j < k; j++) if (overlaps(p, passes[j]!, ABROAD.passGap)) problems.push(`gate ${k}: pass too close to gate ${j}`);
    if (g.kind === "project" ? g.closed !== (g.state === "missing") : !g.closed) problems.push(`gate ${k}: open or closed for the wrong reason`);
    if (g.closed && !g.reason) problems.push(`gate ${k}: closed without a reason`);
    const centre = north ? (p.x0 + p.x1) / 2 : (p.z0 + p.z1) / 2;
    const o = g.outer;
    const start = north ? [centre, L.z0] : [L.x0, centre];
    if (o[0]![0] !== start[0] || o[0]![1] !== start[1]) problems.push(`gate ${k}: way beyond does not start at the pass`);
    for (let s = 0; s + 1 < o.length; s++) {
      const [x0, z0] = o[s]!;
      const [x1, z1] = o[s + 1]!;
      if ((x0 !== x1 && z0 !== z1) || (x0 === x1 && z0 === z1)) problems.push(`gate ${k}: way beyond, segment ${s} not axis-parallel`);
      const seg = { x0: Math.min(x0, x1), z0: Math.min(z0, z1), x1: Math.max(x0, x1), z1: Math.max(z0, z1) };
      if (Math.max(x0, x1) > L.x1) problems.push(`gate ${k}: way beyond east of the land`);
      if (s > 0 && overlaps(seg, L)) problems.push(`gate ${k}: way beyond inside the land`);
      countries.forEach((c, j) => {
        if (overlaps({ x0: seg.x0 - 1, z0: seg.z0 - 1, x1: seg.x1 + 1, z1: seg.z1 + 1 }, c) && (j !== g.country || s + 2 < o.length)) problems.push(`gate ${k}: way beyond crosses country ${j}`);
      });
    }
    if (g.kind === "project") {
      const c = g.country !== undefined ? a.countries[g.country] : undefined;
      const end = o[o.length - 1]!;
      if (!c || !g.plot) problems.push(`gate ${k}: project without country or plot`);
      else if (north ? end[1] !== c.z + c.d || end[0] !== g.plot.x + g.plot.w / 2 : end[0] !== c.x + c.w || end[1] !== g.plot.z + g.plot.d / 2) problems.push(`gate ${k}: way beyond does not end in front of its plot`);
    }
  });

  // --- roads ---------------------------------------------------------------------------------------------
  const water = landscapeAreas(city).filter((w) => w.kind === Landscape.Water);
  let foreignWater = 0;
  let alongWater = 0;
  let length = 0;
  const roadsOf = new Map<number, Set<number>>();
  for (const [k, r] of a.roads.entries()) {
    const g = a.gates[r.gate];
    const where = `road ${k} (${r.from} -> gate ${r.gate})`;
    if (!g) {
      problems.push(`${where}: no such gate`);
      continue;
    }
    if (city.kind[r.from] !== NodeKind.City) problems.push(`${where}: does not start at a city`);
    if (!g.users.includes(r.from)) problems.push(`${where}: its city does not refer to the gate`);
    const set = roadsOf.get(r.gate) ?? new Set<number>();
    set.add(r.from);
    roadsOf.set(r.gate, set);
    const hw = r.width / 2;
    const home = lot(city, r.from);
    const p = r.path;
    const [px, pz] = p[0]!;
    const onEdge = ((pz === home.z0 || pz === home.z1) && px - hw >= home.x0 && px + hw <= home.x1) || ((px === home.x0 || px === home.x1) && pz - hw >= home.z0 && pz + hw <= home.z1);
    if (!onEdge) problems.push(`${where}: does not start on the edge of its city`);
    const north = g.side === "north";
    const c = north ? g.pass.x + g.pass.w / 2 : g.pass.z + g.pass.d / 2;
    const [ex, ez] = p[p.length - 1]!;
    if (north ? ex !== c || ez !== L.z0 + m : ex !== L.x0 + m || ez !== c) problems.push(`${where}: does not end at the inner end of its pass`);
    const chain = new Set<number>([r.from]);
    for (let q = city.parent[r.from]!; q >= 0; q = city.parent[q]!) chain.add(q);
    const others: number[] = [];
    for (const q of chain) if (q !== r.from) for (const s of childrenOf(city, q)) if (!chain.has(s)) others.push(s);
    const pass = passes[r.gate]!;
    const mountains: Box[] = [
      { x0: L.x0, z0: L.z0, x1: L.x1, z1: L.z0 + m },
      { x0: L.x0, z0: L.z0, x1: L.x0 + m, z1: L.z1 },
      { x0: L.x1 - m, z0: L.z0, x1: L.x1, z1: L.z1 },
      { x0: L.x0, z0: L.z1 - m, x1: L.x1, z1: L.z1 },
    ];
    for (let s = 0; s + 1 < p.length; s++) {
      const [x0, z0] = p[s]!;
      const [x1, z1] = p[s + 1]!;
      if ((x0 !== x1 && z0 !== z1) || (x0 === x1 && z0 === z1)) problems.push(`${where}: segment ${s} not axis-parallel or empty`);
      length += Math.abs(x1 - x0) + Math.abs(z1 - z0);
      const body = { x0: Math.min(x0, x1) - hw, z0: Math.min(z0, z1) - hw, x1: Math.max(x0, x1) + hw, z1: Math.max(z0, z1) + hw };
      // The first segment reaches half its width into its city.
      if (s === 0) {
        if (x0 === x1) z0 === home.z1 ? (body.z0 = z0) : (body.z1 = z0);
        else x0 === home.x1 ? (body.x0 = x0) : (body.x1 = x0);
      }
      if (!within(body, L)) problems.push(`${where}: segment ${s} leaves the land`);
      if (overlaps(body, home)) problems.push(`${where}: segment ${s} runs through its own city`);
      for (const o of others) if (overlaps(body, lot(city, o))) problems.push(`${where}: segment ${s} runs through ${o}, a third ${city.kind[o] === NodeKind.Region ? "region" : "city"}`);
      for (const mt of mountains) {
        const inside = cut(body, mt);
        if (area(inside) > 0 && !within(inside, pass)) problems.push(`${where}: segment ${s} runs through the mountains or the coast outside its pass`);
      }
      // Over the water of a region that does not hold the city: the centre line strictly inside such a belt.
      // Along it rather than across: more than the belt is thick.
      for (const w of water) {
        if (chain.has(w.node)) continue;
        let wet = 0;
        if (x0 === x1) {
          if (x0 > w.x && x0 < w.x + w.w) wet = Math.max(0, Math.min(Math.max(z0, z1), w.z + w.d) - Math.max(Math.min(z0, z1), w.z));
        } else if (z0 > w.z && z0 < w.z + w.d) wet = Math.max(0, Math.min(Math.max(x0, x1), w.x + w.w) - Math.max(Math.min(x0, x1), w.x));
        foreignWater += wet;
        alongWater += Math.max(0, wet - Math.min(w.w, w.d));
      }
    }
  }
  if (a.omittedRoads === 0 && a.unrouted === 0) {
    a.gates.forEach((g, k) => {
      const laid = roadsOf.get(k) ?? new Set<number>();
      for (const u of g.users) if (!laid.has(u)) problems.push(`gate ${k}: no road from ${u}`);
    });
  }
  return { problems, foreignWater, alongWater, length };
}
