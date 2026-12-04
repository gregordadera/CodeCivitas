/**
 * The ways in the city plan (`CityPlan.ways`): the crossings and the roads abroad are kept point for
 * point while they hold, and only the others are laid anew. A plan without ways gives the city a fresh layout gives and
 * keeps its ways from then on; ways found by older rules stay; a lot, a river or a moved side on a way lays that way
 * anew, and only that one.
 */

import { describe, expect, it } from "vitest";
import {
  buildCity,
  cityCrossings,
  encodeCity,
  followPlan,
  LAYOUT,
  NodeKind,
  PlanWay,
  readWays,
  writeWays,
  type CityPackage,
  type CityPlan,
  type Model,
  type PlanWayEntry,
} from "../src/index.js";
import { generateModel, PRESETS } from "../../sample/src/generator.js";
import { abroadProblems } from "./abroad-check.js";
import { landscapeProblems } from "./landscape-check.js";

const bytes = (city: CityPackage) => JSON.stringify(encodeCity(city));
const id = (city: CityPackage, i: number) => city.strings[city.idRef[i]!]!;

interface Box {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}
const lotBox = (city: CityPackage, i: number): Box => {
  const o = i * 4;
  return { x0: city.lot[o]!, z0: city.lot[o + 1]!, x1: city.lot[o]! + city.lot[o + 2]!, z1: city.lot[o + 1]! + city.lot[o + 3]! };
};
const overlaps = (a: Box, b: Box, gap = 0) => a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.z0 < b.z1 + gap && b.z0 < a.z1 + gap;
const deck = (ax: number, az: number, bx: number, bz: number, hw: number): Box => ({ x0: Math.min(ax, bx) - hw, z0: Math.min(az, bz) - hw, x1: Math.max(ax, bx) + hw, z1: Math.max(az, bz) + hw });
function childrenOf(city: CityPackage, p: number): number[] {
  const out: number[] = [];
  for (let c = p + 1; c < city.subtreeEnd[p]!; c = city.subtreeEnd[c]!) out.push(c);
  return out;
}

/**
 * A way led from where it starts over the point (cx, cz) to where it ends: a metre along its first stretch, then to the
 * point and on to a metre before its end, in axis-parallel stretches (points that repeat and stretches in one line
 * taken out).
 */
function through(p: readonly number[], cx: number, cz: number): number[] {
  const n = p.length;
  const p1 = [p[0]! + Math.sign(p[2]! - p[0]!), p[1]! + Math.sign(p[3]! - p[1]!)];
  const q = [p[n - 2]! - Math.sign(p[n - 2]! - p[n - 4]!), p[n - 1]! - Math.sign(p[n - 1]! - p[n - 3]!)];
  const raw = [p[0]!, p[1]!, p1[0]!, p1[1]!, cx, p1[1]!, cx, cz, q[0]!, cz, q[0]!, q[1]!, p[n - 2]!, p[n - 1]!];
  const out: number[] = [];
  for (let i = 0; i < raw.length; i += 2) {
    out.push(raw[i]!, raw[i + 1]!);
    for (;;) {
      const m = out.length;
      if (m >= 4 && out[m - 4] === out[m - 2] && out[m - 3] === out[m - 1]) out.splice(m - 2, 2);
      else if (m >= 6 && ((out[m - 6] === out[m - 4] && out[m - 4] === out[m - 2]) || (out[m - 5] === out[m - 3] && out[m - 3] === out[m - 1]))) out.splice(m - 4, 2);
      else break;
    }
  }
  return out;
}

/** The decks of the stretches of a way. */
const stretches = (p: readonly number[], hw: number): Box[] => {
  const out: Box[] = [];
  for (let s = 0; s + 3 < p.length; s += 2) out.push(deck(p[s]!, p[s + 1]!, p[s + 2]!, p[s + 3]!, hw));
  return out;
};

/** Every way of a city by what it connects: crossings by their two cities and kind, roads by city and gate. */
function waysOf(city: CityPackage): Map<string, { points: number[]; width: number; sides: [number, number] | null }> {
  const out = new Map<string, { points: number[]; width: number; sides: [number, number] | null }>();
  for (const c of cityCrossings(city)) out.set(`c ${id(city, c.from)} ${id(city, c.to)} ${c.kind === 4 ? "f" : ""}`, { points: c.path.flat(), width: c.width, sides: c.sides });
  const ab = city.abroad;
  if (ab) for (const r of ab.roads) out.set(`r ${id(city, r.from)} ${ab.gates[r.gate]!.kind} ${ab.gates[r.gate]!.name} ${ab.gates[r.gate]!.path ?? ""}`, { points: r.path.flat(), width: r.width, sides: null });
  return out;
}

/** The model without the projects of a solution folder (a region taken away), their types and edges. */
function withoutFolder(model: Model, folder: string): Model {
  const gone = new Set(model.projects.filter((p) => p.folder === folder).map((p) => p.id));
  const types = model.types.filter((t) => !gone.has(t.project));
  const kept = new Set(types.map((t) => t.id));
  return {
    ...model,
    projects: model.projects.filter((p) => !gone.has(p.id)).map((p) => ({ ...p, ...(p.outsideProjects ? { outsideProjects: p.outsideProjects.filter((o) => !gone.has(o.name)) } : {}) })),
    types,
    edges: model.edges.filter((e) => kept.has(e.from) && kept.has(e.to)),
    members: model.members?.filter((m) => kept.has(m.type)),
    memberEdges: undefined,
  } as Model;
}

const small = generateModel({ ...PRESETS.S, seed: 1 });

describe("ways in the city plan", () => {
  it("writes the ways of a fresh layout into the plan and keeps every one of them with that plan", () => {
    const fresh = buildCity(small);
    const ways = readWays(fresh.plan);
    expect(ways.length).toBe(cityCrossings(fresh.city).length + fresh.city.abroad!.roads.length);
    expect(ways.filter((w) => w.kind === PlanWay.Road).length).toBe(fresh.city.abroad!.roads.length);
    expect(fresh.report).toMatchObject({ waysKept: 0, waysLaid: ways.length });
    const again = buildCity(small, { plan: fresh.plan });
    expect(again.report).toMatchObject({ waysKept: ways.length, waysLaid: 0 });
    expect(bytes(again.city)).toBe(bytes(fresh.city));
    expect(again.plan).toEqual(fresh.plan);
    // Through JSON, as the server writes and reads it (and as the model worker hands it over).
    const read = JSON.parse(JSON.stringify(fresh.plan)) as CityPlan;
    expect(bytes(buildCity(small, { plan: read }).city)).toBe(bytes(fresh.city));
  });

  it("lays the ways of a plan without ways once as a fresh layout does, then keeps them", () => {
    const fresh = buildCity(small);
    const old: CityPlan = { ...fresh.plan };
    delete old.ways;
    delete old.gates;
    const first = buildCity(small, { plan: old });
    expect(first.report).toMatchObject({ waysKept: 0, waysLaid: readWays(fresh.plan).length });
    expect(bytes(first.city)).toBe(bytes(fresh.city));
    expect(first.plan).toEqual(fresh.plan);
  });

  it("keeps a way found by other rules while it holds, point for point", () => {
    const fresh = buildCity(small);
    const city = fresh.city;
    // A straight crossing between two sides with room beside it: moved 2 m along the edges it is another way, one the
    // rules of today would not lay, but it still starts and ends on the sides and keeps clear of everything.
    const ways = readWays(fresh.plan);
    let changed = -1;
    let moved: number[] = [];
    for (const [k, c] of cityCrossings(city).entries()) {
      if (c.path.length !== 2 || c.path[0]![0] !== c.path[1]![0]) continue;
      const [sa, sb] = c.sides;
      const a = lotBox(city, sa);
      const b = lotBox(city, sb);
      const hw = c.width / 2;
      const x = c.path[0]![0] + 2;
      if (x - hw < Math.max(a.x0, b.x0) || x + hw > Math.min(a.x1, b.x1)) continue;
      const common = city.parent[sa]!;
      const r = deck(x, c.path[0]![1], x, c.path[1]![1], hw);
      if (childrenOf(city, common).some((o) => o !== sa && o !== sb && overlaps(r, lotBox(city, o), LAYOUT.crossingClearance))) continue;
      changed = k;
      moved = ways[k]!.points.map((v, i) => (i % 2 === 0 ? v + 2 : v));
      break;
    }
    expect(changed).toBeGreaterThanOrEqual(0);
    const plan: CityPlan = { ...fresh.plan, ways: writeWays(ways.map((w, k) => (k === changed ? { ...w, points: moved } : w))) };
    const next = buildCity(small, { plan });
    expect(next.report).toMatchObject({ waysKept: ways.length, waysLaid: 0 });
    const before = cityCrossings(city);
    const after = cityCrossings(next.city);
    expect(after.length).toBe(before.length);
    for (const [k, c] of after.entries()) {
      if (k === changed) expect(c.path.map(([x, z]) => [x - 2, z])).toEqual(before[k]!.path);
      else expect(c.path).toEqual(before[k]!.path);
    }
    // And it stays so.
    expect(bytes(buildCity(small, { plan: next.plan }).city)).toBe(bytes(next.city));
  });

  it("lays a way anew, and only that one, when a lot stands on it", () => {
    const fresh = buildCity(small);
    const city = fresh.city;
    const ways = readWays(fresh.plan);
    const crossings = cityCrossings(city);
    // A crossing led in the plan through the middle of a third child of its group: as if that one stood on it.
    const target = crossings.findIndex((c) => c.kind !== 4 && childrenOf(city, city.parent[c.sides[0]]!).length > 2);
    const c = crossings[target]!;
    const common = city.parent[c.sides[0]]!;
    const third = childrenOf(city, common).find((o) => o !== c.sides[0] && o !== c.sides[1])!;
    const t = lotBox(city, third);
    const points = through(c.path.flat(), Math.round((t.x0 + t.x1) / 2), Math.round((t.z0 + t.z1) / 2));
    expect(stretches(points, c.width / 2).some((r) => overlaps(r, t))).toBe(true);
    // The plan keeps the points relative to the corner of the group.
    const [ox, oz] = [city.lot[common * 4]!, city.lot[common * 4 + 1]!];
    const relative = points.map((v, i) => v - (i % 2 === 0 ? ox : oz));
    const plan: CityPlan = { ...fresh.plan, ways: writeWays(ways.map((w, k) => (k === target ? { ...w, points: relative } : w))) };
    const next = buildCity(small, { plan });
    expect(next.report).toMatchObject({ waysKept: ways.length - 1, waysLaid: 1 });
    expect(landscapeProblems(next.city)).toEqual([]);
    expect(abroadProblems(next.city).problems).toEqual([]);
    const after = cityCrossings(next.city);
    expect(after.length).toBe(crossings.length);
    for (const [k, x] of after.entries()) if (k !== target) expect(x.path).toEqual(crossings[k]!.path);
    expect(after[target]!.path.flat()).not.toEqual(points);
    // The way laid anew is kept from then on.
    expect(buildCity(small, { plan: next.plan }).report).toMatchObject({ waysLaid: 0 });
  });

  it("lays a road abroad anew when it runs through a city, and keeps the others", () => {
    const fresh = buildCity(small);
    const city = fresh.city;
    const ways = readWays(fresh.plan);
    const at = ways.findIndex((w) => w.kind === PlanWay.Road);
    const road = ways[at]!;
    // A region of the land that does not hold the city: its lot stands in the way of the road.
    const other = childrenOf(city, 0).find((o) => !(road.from >= o && road.from < city.subtreeEnd[o]!))!;
    const t = lotBox(city, other);
    const points = through(road.points, Math.round((t.x0 + t.x1) / 2), Math.round((t.z0 + t.z1) / 2));
    expect(stretches(points, road.width / 2).some((r) => overlaps(r, t))).toBe(true);
    const plan: CityPlan = { ...fresh.plan, ways: writeWays(ways.map((w, k) => (k === at ? { ...w, points } : w))) };
    const next = buildCity(small, { plan });
    expect(next.report).toMatchObject({ waysKept: ways.length - 1, waysLaid: 1 });
    expect(abroadProblems(next.city).problems).toEqual([]);
    const before = city.abroad!.roads;
    const after = next.city.abroad!.roads;
    expect(after.length).toBe(before.length);
    for (const [k, r] of after.entries()) if (k !== at - cityCrossings(city).length) expect(r).toEqual(before[k]);
    expect(after[at - cityCrossings(city).length]!.path.flat()).not.toEqual(points);
  });

  it("takes the ways of a region taken away out of the plan and keeps every other way", () => {
    const fresh = buildCity(small);
    const folder = "src/Media";
    const smaller = withoutFolder(small, folder);
    const next = buildCity(smaller, { plan: fresh.plan });
    expect(landscapeProblems(next.city)).toEqual([]);
    const gone = new Set(small.projects.filter((p) => p.folder === folder).map((p) => p.id));
    const before = waysOf(fresh.city);
    const after = waysOf(next.city);
    for (const key of after.keys()) for (const g of gone) expect(key.split(" ").slice(1, 3)).not.toContain(g);
    let same = 0;
    for (const [key, way] of after) {
      const old = before.get(key);
      if (!old) continue;
      // Nothing stands where it ran: it keeps its course (a width may follow the strength of its connection).
      expect(way.points, key).toEqual(old.points);
      same++;
    }
    expect(same).toBeGreaterThan(100);
    for (const w of readWays(next.plan)) if (w.kind !== PlanWay.Road) expect(gone.has(next.plan.ids[w.from]!) || gone.has(next.plan.ids[w.to]!)).toBe(false);
  });

  it("gives a new region its ways and leaves the old ones where nothing new stands on them", () => {
    const smaller = withoutFolder(small, "src/Media");
    const base = buildCity(smaller);
    const next = buildCity(small, { plan: base.plan });
    expect(landscapeProblems(next.city)).toEqual([]);
    expect(abroadProblems(next.city).problems).toEqual([]);
    const before = waysOf(base.city);
    const after = waysOf(next.city);
    const fresh = [...after.keys()].filter((k) => !before.has(k));
    expect(fresh.length).toBeGreaterThan(0);
    // An old way that changed ran where something new stands now: a lot of the new region (with its river), or a side
    // that moved or grew.
    const region = [...Array(next.city.nodeCount).keys()].find((i) => id(next.city, i) === "~r:src/Media")!;
    const blocked = lotBox(next.city, region);
    const grown = { x0: blocked.x0 - 40, z0: blocked.z0 - 40, x1: blocked.x1 + 40, z1: blocked.z1 + 40 };
    let changed = 0;
    for (const [key, way] of after) {
      const old = before.get(key);
      if (!old || old.points.join() === way.points.join()) continue;
      changed++;
      let near = false;
      for (let s = 0; s + 3 < old.points.length; s += 2) if (overlaps(deck(old.points[s]!, old.points[s + 1]!, old.points[s + 2]!, old.points[s + 3]!, old.width / 2), grown)) near = true;
      expect(near || old.width !== way.width, `${key} changed far from the new region`).toBe(true);
    }
    expect(changed).toBeLessThan(after.size / 4);
  });

  it("carries the ways through followPlan by node: a city taken out takes its ways with it", () => {
    const fresh = buildCity(small);
    const plan = fresh.plan;
    // A city renamed by a comparison: its ways follow under the new ID.
    const isCity = (i: number) => !plan.ids[i]!.startsWith("~") && plan.parents[i]! >= 0 && !plan.ids[plan.parents[i]!]!.startsWith("~n:");
    const city = plan.ids.find((_, i) => isCity(i))!;
    const followed = followPlan(plan, { afterOf: (x) => x, groupAfterOf: (x) => (x === city ? `${city}Renamed` : x) });
    const keyed = (p: CityPlan) => readWays(p).map((w) => `${w.kind} ${p.ids[w.from]} ${w.kind === PlanWay.Road ? p.gates![w.to] : p.ids[w.to]} ${w.points.join(",")}`);
    expect(keyed(followed)).toEqual(keyed(plan).map((k) => k.split(` ${city} `).join(` ${city}Renamed `).replace(new RegExp(` ${city}$`), ` ${city}Renamed`)));
    // A city whose new ID another one held: the other goes with its ways.
    const touching = new Set(readWays(plan).flatMap((w) => (w.kind === PlanWay.Road ? [w.from] : [w.from, w.to])));
    const other = plan.ids.find((x, i) => x !== city && isCity(i) && touching.has(i))!;
    const merged = followPlan(plan, { afterOf: (x) => x, groupAfterOf: (x) => (x === city ? other : x) });
    const ways = readWays(merged);
    expect(ways.length).toBeLessThan(readWays(plan).length);
    for (const w of ways) expect(merged.ids[w.from]).toBeDefined();
  });

  it("writes the points compactly where the stretches take turns and in full where they do not", () => {
    const ways: PlanWayEntry[] = [
      { kind: PlanWay.Crossing, from: 1, to: 2, width: 6, narrowed: false, wet: 0, points: [10, 0, 10, 40, 30, 40, 30, 90] },
      { kind: PlanWay.Footbridge, from: 2, to: 1, width: 2, narrowed: false, wet: 12, points: [0, 5, 20, 5, 20, 9] },
      { kind: PlanWay.Road, from: 3, to: 0, width: 2, narrowed: true, wet: 0, points: [0, 0, 0, 10, 0, 20, 5, 20] },
      { kind: PlanWay.Crossing, from: 3, to: 1, width: 4, narrowed: false, wet: 0, points: [7, 8, 7, 9] },
    ];
    const written = writeWays(ways);
    // Six numbers a way, then two for the first point and one for each further point; in full for the third.
    expect(written.length).toBe(6 + 5 + 6 + 4 + 6 + 8 + 6 + 3);
    expect(readWays({ ids: ["a", "b", "c", "d"], gates: ["p|x"], ways: written })).toEqual(ways);
    // A broken entry ends the list there.
    const broken = [...written.slice(0, 11), 99, 1];
    expect(readWays({ ids: ["a", "b", "c", "d"], gates: ["p|x"], ways: broken })).toEqual(ways.slice(0, 1));
    expect(readWays({ ids: ["a"], ways: written })).toEqual([]);
  });

  it("keeps the ways after small changes of a larger city, valid, and lays anew only where a lot moved", () => {
    const model = generateModel({ types: 2_000, seed: 8, members: true });
    const base = buildCity(model);
    const before = waysOf(base.city);
    const plain = model.types.filter((t) => t.outer === null && !t.name.includes("<"));
    const largest = plain.reduce((a, b) => (b.metrics.members > a.metrics.members ? b : a));
    let kept = 0;
    let all = 0;
    for (let k = 0; k < 6; k++) {
      const t = plain[(k * 7919) % plain.length]!;
      const name = `Large${k}${t.name}`;
      const next: Model = { ...model, types: [...model.types, { ...structuredClone(t), id: t.id.replace(/\|.*$/, `|${t.ns}.${name}`), name, qualifiedName: `${t.ns}.${name}`, kind: "class", metrics: { ...largest.metrics } }] };
      const built = buildCity(next, { plan: base.plan });
      expect(landscapeProblems(built.city)).toEqual([]);
      expect(abroadProblems(built.city).problems).toEqual([]);
      for (const [key, way] of waysOf(built.city)) {
        const old = before.get(key);
        if (!old) continue;
        all++;
        if (old.points.join() === way.points.join()) kept++;
      }
      // The plan of the new city reproduces it.
      if (k === 0) expect(bytes(buildCity(next, { plan: built.plan }).city)).toBe(bytes(built.city));
    }
    expect(kept / all).toBeGreaterThan(0.97);
  });

  it("lays every way anew without a plan, as a city surveyed anew", () => {
    const fresh = buildCity(small);
    const anew = buildCity(small);
    expect(anew.report).toMatchObject({ planUsed: false, waysKept: 0 });
    expect(bytes(anew.city)).toBe(bytes(fresh.city));
  });
});
