/**
 * Districts with rings packed around a middle: the packing itself, and the properties of the layout
 * on generated models with a coarse zoning: valid, no overlap, the same input gives the same city, the plan reproduces
 * it, a small change keeps at least 98 % of the positions with the plan, a changed ring lays its group out once and
 * then it stays, a district that grows does not lay its group out again.
 *
 * `CODECIVITAS_STABILITY=full` runs more sizes, seeds and changes (several minutes), and prints how far the lots that
 * moved went and how many of the ways stayed point for point.
 */

import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkCity,
  cityCrossings,
  compareModels,
  comparisonIndex,
  encodeCity,
  followPlan,
  NodeKind,
  ZONE_RINGS,
  type CityPackage,
  type CityPlan,
  type LayoutZoning,
  type Model,
  type TypeNode,
  type ZoneRing,
} from "../src/index.js";
import { packBlocks, type Box } from "../src/layout/pack.js";
import { LAYOUT } from "../src/layout/params.js";
import { packAround, packRings } from "../src/layout/zoning-pack.js";
import { generateModel } from "../../sample/src/generator.js";
import { createRandom, siblingConflicts } from "./model-builder.js";

const FULL = process.env.CODECIVITAS_STABILITY === "full";
const bytes = (city: CityPackage) => JSON.stringify(encodeCity(city));
const level = (ring: number) => (ring < 0 ? 1 : ring);

/** Problems of a packing around a middle: overlaps, and items of an outer ring inside the box of the inner rings. */
function aroundProblems(boxes: readonly Box[], ring: readonly number[], gap: number): string[] {
  const out: string[] = [];
  for (let a = 0; a < boxes.length; a++) {
    for (let b = a + 1; b < boxes.length; b++) {
      const p = boxes[a]!;
      const q = boxes[b]!;
      if (p.x < q.x + q.w + gap && q.x < p.x + p.w + gap && p.z < q.z + q.d + gap && q.z < p.z + p.d + gap) out.push(`${a} and ${b} closer than the gap`);
    }
  }
  for (let r = 1; r <= 2; r++) {
    const inside = boxes.filter((_, k) => level(ring[k]!) < r);
    if (inside.length === 0) continue;
    const x0 = Math.min(...inside.map((b) => b.x));
    const z0 = Math.min(...inside.map((b) => b.z));
    const x1 = Math.max(...inside.map((b) => b.x + b.w));
    const z1 = Math.max(...inside.map((b) => b.z + b.d));
    boxes.forEach((b, k) => {
      if (level(ring[k]!) >= r && b.x < x1 + gap && x0 < b.x + b.w + gap && b.z < z1 + gap && z0 < b.z + b.d + gap) out.push(`${k} (ring ${level(ring[k]!)}) reaches into the rings inside ${r}`);
    });
  }
  return out;
}

describe("packAround", () => {
  it("keeps each outer ring out of the box of the rings inside it, without overlaps, and is packBlocks with one ring", () => {
    const random = createRandom(21);
    for (let c = 0; c < 400; c++) {
      const n = 1 + Math.floor(random() * 14);
      const w = Array.from({ length: n }, () => 10 + Math.floor(random() * (random() < 0.2 ? 200 : 60)));
      const d = Array.from({ length: n }, () => 10 + Math.floor(random() * (random() < 0.2 ? 200 : 60)));
      const ring = Array.from({ length: n }, () => Math.floor(random() * 4) - 1);
      const gap = 4 + Math.floor(random() * 3) * 2;
      const x = new Array<number>(n).fill(0);
      const z = new Array<number>(n).fill(0);
      const size = packAround(w, d, n, ring, gap, 1.4, x, z);
      const boxes = w.map((wk, k) => ({ x: x[k]!, z: z[k]!, w: wk, d: d[k]! }));
      expect(aroundProblems(boxes, ring, gap), `case ${c}`).toEqual([]);
      expect(Math.min(...x)).toBe(0);
      expect(Math.min(...z)).toBe(0);
      expect(Math.max(...boxes.map((b) => b.x + b.w))).toBe(size.w);
      expect(Math.max(...boxes.map((b) => b.z + b.d))).toBe(size.d);
      // The same input, the same packing.
      const x2 = new Array<number>(n).fill(0);
      const z2 = new Array<number>(n).fill(0);
      expect(packAround(w, d, n, ring, gap, 1.4, x2, z2)).toEqual(size);
      expect([x2, z2]).toEqual([x, z]);
      // One ring present: as without rings.
      const one = ring.map(() => ring[0]!);
      const bx = new Array<number>(n).fill(0);
      const bz = new Array<number>(n).fill(0);
      expect(packAround(w, d, n, one, gap, 1.4, x2, z2)).toEqual(packBlocks(w, d, n, gap, 1.4, bx, bz));
      expect([x2, z2]).toEqual([bx, bz]);
    }
  });

  it("puts the core in the middle of four equal districts around it", () => {
    // One core district and eight others of the same size: the core is surrounded.
    const n = 9;
    const w = new Array<number>(n).fill(30);
    const d = new Array<number>(n).fill(30);
    const ring = [1, 1, 1, 1, 0, 1, 1, 1, 1];
    const x = new Array<number>(n).fill(0);
    const z = new Array<number>(n).fill(0);
    const size = packAround(w, d, n, ring, 6, 1, x, z);
    expect(size).toEqual({ w: 102, d: 102 });
    expect([x[4], z[4]]).toEqual([36, 36]);
  });

  it("wastes less land than the bands on mixed districts", () => {
    const random = createRandom(5);
    let around = 0;
    let bands = 0;
    for (let c = 0; c < 300; c++) {
      const n = 3 + Math.floor(random() * 10);
      const w = Array.from({ length: n }, () => 20 + Math.floor(random() * 80));
      const d = Array.from({ length: n }, () => 20 + Math.floor(random() * 80));
      const ring = Array.from({ length: n }, () => Math.floor(random() * 4) - 1);
      const x = new Array<number>(n).fill(0);
      const z = new Array<number>(n).fill(0);
      const a = packAround(w, d, n, ring, 6, 1.4, x, z);
      const b = packRings(w, d, n, ring, 6, 1.4, x, z);
      around += a.w * a.d;
      bands += b.w * b.d;
    }
    expect(around).toBeLessThan(bands * 0.95);
  });
});

const CORE = new Set(["Models", "Events", "Commands", "Queries", "Validation"]);
const MIDDLE = new Set(["Services", "Handlers", "Internal", "Mapping"]);

/**
 * A coarse zoning as an agent might give it: a ring for every district that has a sibling district, by the last part
 * of its namespace (`names`) or at random (`random`).
 */
function coarseZoning(city: CityPackage, rule: "names" | "random", seed: number): Map<string, ZoneRing> {
  const random = createRandom(seed);
  const count = new Map<number, number>();
  for (let i = 1; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.District) count.set(city.parent[i]!, (count.get(city.parent[i]!) ?? 0) + 1);
  const out = new Map<string, ZoneRing>();
  for (let i = 1; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.District || (count.get(city.parent[i]!) ?? 0) < 2) continue;
    const id = city.strings[city.idRef[i]!]!;
    const ns = id.slice(id.indexOf("|") + 1);
    const last = ns.slice(ns.lastIndexOf(".") + 1).replace(/\d+$/, "");
    out.set(id, rule === "random" ? ZONE_RINGS[Math.floor(random() * 3)]! : CORE.has(last) ? "core" : MIDDLE.has(last) ? "middle" : "edge");
  }
  return out;
}

/** Children of a node in the city package. */
function childrenOf(city: CityPackage, p: number): number[] {
  const out: number[] = [];
  for (let c = p + 1; c < city.subtreeEnd[p]!; c = city.subtreeEnd[c]!) out.push(c);
  return out;
}

/**
 * Problems of the rings in a city: in every group with rings, the districts of an outer ring keep out of the box of
 * the inner rings. The building field of a district counts as the middle (the box of its buildings).
 */
function ringProblems(city: CityPackage, rings: ReadonlyMap<string, ZoneRing>): string[] {
  const out: string[] = [];
  const ringOf = (i: number) => {
    const r = rings.get(city.strings[city.idRef[i]!]!);
    return r === undefined ? -1 : ZONE_RINGS.indexOf(r);
  };
  for (let p = 0; p < city.nodeCount; p++) {
    if (city.kind[p] === NodeKind.Building) continue;
    const kids = childrenOf(city, p);
    if (!kids.some((c) => ringOf(c) >= 0)) continue;
    const boxes: Box[] = [];
    const ring: number[] = [];
    const buildings = kids.filter((c) => city.kind[c] === NodeKind.Building);
    if (buildings.length > 0) {
      const l = city.lot;
      const x0 = Math.min(...buildings.map((b) => l[b * 4]!));
      const z0 = Math.min(...buildings.map((b) => l[b * 4 + 1]!));
      boxes.push({ x: x0, z: z0, w: Math.max(...buildings.map((b) => l[b * 4]! + l[b * 4 + 2]!)) - x0, d: Math.max(...buildings.map((b) => l[b * 4 + 1]! + l[b * 4 + 3]!)) - z0 });
      ring.push(-1);
    }
    for (const c of kids) {
      if (city.kind[c] === NodeKind.Building) continue;
      boxes.push({ x: city.lot[c * 4]!, z: city.lot[c * 4 + 1]!, w: city.lot[c * 4 + 2]!, d: city.lot[c * 4 + 3]! });
      ring.push(ringOf(c));
    }
    // Only the rings matter here; streets between the boxes are checked by `checkCity` and `siblingConflicts`.
    for (const problem of aroundProblems(boxes, ring, 0)) if (problem.includes("reaches")) out.push(`${city.strings[city.idRef[p]!]}: ${problem}`);
  }
  return out;
}

/** Lot of every node relative to its parent, as the plan keeps it, by ID. */
function planned(plan: CityPlan): Map<string, string> {
  const out = new Map<string, string>();
  plan.ids.forEach((id, i) => out.set(`${plan.ids[plan.parents[i]!] ?? ""}>${id}`, plan.rects.slice(i * 4, i * 4 + 4).join(",")));
  return out;
}

/** Share of the absolute lots (a renamed node under its new ID) that stay. */
function sameShare(before: CityPackage, after: CityPackage, renamed: ReadonlyMap<string, string> = new Map()): number {
  const lots = (city: CityPackage) => {
    const out = new Map<string, string>();
    for (let i = 0; i < city.nodeCount; i++) out.set(city.strings[city.idRef[i]!]!, city.lot.subarray(i * 4, i * 4 + 4).join(","));
    return out;
  };
  const a = lots(before);
  const b = lots(after);
  let both = 0;
  let same = 0;
  for (const [id, lot] of a) {
    const other = b.get(renamed.get(id) ?? id);
    if (other === undefined) continue;
    both++;
    if (other === lot) same++;
  }
  return both === 0 ? 1 : same / both;
}

/** Lots that moved by the corner (a renamed one under its new ID): how many, metres in all, the largest, over 100 m. */
function moves(before: CityPackage, after: CityPackage, renamed: ReadonlyMap<string, string>): { moved: number; metres: number; largest: number; jumps: number } {
  const at = (city: CityPackage) => {
    const out = new Map<string, [number, number, string]>();
    for (let i = 0; i < city.nodeCount; i++) out.set(city.strings[city.idRef[i]!]!, [city.lot[i * 4]!, city.lot[i * 4 + 1]!, city.lot.subarray(i * 4, i * 4 + 4).join(",")]);
    return out;
  };
  const a = at(before);
  const b = at(after);
  const out = { moved: 0, metres: 0, largest: 0, jumps: 0 };
  for (const [id, [x, z, lot]] of a) {
    const other = b.get(renamed.get(id) ?? id);
    if (!other || other[2] === lot) continue;
    const d = Math.hypot(other[0] - x, other[1] - z);
    out.moved++;
    out.metres += d;
    out.largest = Math.max(out.largest, d);
    if (d > 100) out.jumps++;
  }
  return out;
}

/** Crossings in both cities by their two cities and kind, and those of them that stayed point for point. */
function waysKept(before: CityPackage, after: CityPackage): { both: number; same: number } {
  const ways = (city: CityPackage) => new Map(cityCrossings(city).map((c) => [`${city.strings[city.idRef[c.from]!]} ${city.strings[city.idRef[c.to]!]} ${c.kind === 4}`, c.path.join(" ")]));
  const a = ways(before);
  const b = ways(after);
  let both = 0;
  let same = 0;
  for (const [key, path] of a) {
    const other = b.get(key);
    if (other === undefined) continue;
    both++;
    if (other === path) same++;
  }
  return { both, same };
}

type Change = "add type" | "remove type" | "add member" | "rename type";
const CHANGES: Change[] = ["add type", "remove type", "add member", "rename type"];

function change(model: Model, kind: Change, random: () => number, tag: string): { model: Model; renamed: Map<string, string>; what: string } {
  const next = structuredClone(model);
  const outers = new Set(next.types.map((t) => t.outer).filter((o) => o !== null));
  const pool: TypeNode[] = next.types.filter((t) => t.outer === null && !outers.has(t.id) && !t.name.includes("<"));
  const t = pool[Math.floor(random() * pool.length)]!;
  const renamed = new Map<string, string>();
  switch (kind) {
    case "add type": {
      const name = `Added${tag}${t.name}`;
      next.types.push({ ...structuredClone(t), id: t.id.replace(/\|.*$/, `|${t.ns}.${name}`), name, qualifiedName: `${t.ns}.${name}` });
      return { model: next, renamed, what: `add ${name}` };
    }
    case "remove type":
      next.types = next.types.filter((x) => x.id !== t.id);
      next.edges = next.edges.filter((e) => e.from !== t.id && e.to !== t.id);
      if (next.members) next.members = next.members.filter((m) => m.type !== t.id);
      if (next.memberEdges) {
        const known = new Set((next.members ?? []).map((m) => m.id));
        next.memberEdges = next.memberEdges.filter((e) => known.has(e.from) && known.has(e.to));
      }
      return { model: next, renamed, what: `remove ${t.id}` };
    case "add member":
      t.metrics = { ...t.metrics, members: t.metrics.members + 1, loc: t.metrics.loc + 5 + Math.floor(random() * 40) };
      return { model: next, renamed, what: `add a member to ${t.id}` };
    case "rename type": {
      const old = t.id;
      const name = `${t.name}Renamed${tag}`;
      t.id = old.replace(/\|.*$/, `|${t.ns}.${name}`);
      t.name = name;
      t.qualifiedName = `${t.ns}.${name}`;
      for (const e of next.edges) {
        if (e.from === old) e.from = t.id;
        if (e.to === old) e.to = t.id;
      }
      for (const m of next.members ?? []) if (m.type === old) m.type = t.id;
      renamed.set(old, t.id);
      return { model: next, renamed, what: `rename ${old}` };
    }
  }
}

describe("layout with rings around a middle", () => {
  const sizes = FULL ? [600, 2_000, 20_000] : [600, 2_000];
  const seeds = (types: number) => (FULL && types < 20_000 ? [1, 2, 3, 4, 5] : [1, 2]);
  for (const types of sizes) {
    for (const seed of seeds(types)) {
      for (const rule of ["names", "random"] as const) {
        it(`${types} types, seed ${seed}, rings by ${rule}: valid, settled, and 98 % of the positions stay after a small change`, { timeout: FULL ? 1_800_000 : 120_000 }, () => {
          const model = generateModel({ types, seed, members: true, shape: seed % 2 === 0 ? "tangled" : "layered" });
          const base = buildCity(model);
          const districts = coarseZoning(base.city, rule, seed);
          expect(districts.size).toBeGreaterThan(3);
          const zoning: LayoutZoning = { districts };
          const fresh = buildCity(model, { zoning });
          expect(checkCity(fresh.city)).toEqual([]);
          expect(siblingConflicts(fresh.city)).toBe(0);
          expect(ringProblems(fresh.city, districts)).toEqual([]);
          // The same input, the same city; its plan keeps every lot and lists the rings it followed.
          expect(bytes(buildCity(model, { zoning }).city)).toBe(bytes(fresh.city));
          const again = buildCity(model, { plan: fresh.plan, zoning });
          expect(bytes(again.city)).toBe(bytes(fresh.city));
          expect(again.report).toMatchObject({ moved: 0, placed: 0 });
          expect(fresh.plan.rings!.length).toBe(2 * districts.size);
          // Zoning given to a city planned without it: laid out once by rings, then settled.
          const later = buildCity(model, { plan: base.plan, zoning });
          expect(checkCity(later.city)).toEqual([]);
          expect(siblingConflicts(later.city)).toBe(0);
          expect(ringProblems(later.city, districts)).toEqual([]);
          expect(bytes(buildCity(model, { plan: later.plan, zoning }).city)).toBe(bytes(later.city));
          // Buildings keep their lots in their districts.
          const before = planned(base.plan);
          const after = planned(later.plan);
          let buildings = 0;
          let kept = 0;
          for (const [key, rect] of before) {
            if (!key.startsWith("~n:") || key.split(">")[1]!.startsWith("~")) continue;
            buildings++;
            if (after.get(key) === rect) kept++;
          }
          expect(kept / buildings).toBeGreaterThanOrEqual(0.98);

          const random = createRandom(seed * 7919 + types);
          const trials = FULL ? 6 : 1;
          const worst: string[] = [];
          const moved = { moved: 0, metres: 0, largest: 0, jumps: 0 };
          const stayed = { both: 0, same: 0 };
          for (const kind of CHANGES) {
            for (let k = 0; k < trials; k++) {
              const next = change(model, kind, random, `${k}`);
              const plan = next.renamed.size === 0 ? fresh.plan : followPlan(fresh.plan, comparisonIndex(compareModels(model, next.model)));
              const built = buildCity(next.model, { plan, zoning });
              const share = sameShare(fresh.city, built.city, next.renamed);
              if (share < 0.98) worst.push(`${next.what}: ${(share * 100).toFixed(2)} %`);
              const m = moves(fresh.city, built.city, next.renamed);
              moved.moved += m.moved;
              moved.metres += m.metres;
              moved.largest = Math.max(moved.largest, m.largest);
              moved.jumps += m.jumps;
              const w = waysKept(fresh.city, built.city);
              stayed.both += w.both;
              stayed.same += w.same;
              expect(checkCity(built.city), next.what).toEqual([]);
              expect(siblingConflicts(built.city), next.what).toBe(0);
            }
          }
          if (FULL) console.log(`${types} types, seed ${seed}, rings by ${rule}: moved ${moved.moved} lots, mean ${(moved.moved > 0 ? moved.metres / moved.moved : 0).toFixed(1)} m, largest ${moved.largest.toFixed(0)} m, ${moved.jumps} over 100 m; ways kept ${((stayed.same / Math.max(1, stayed.both)) * 100).toFixed(2)} % of ${stayed.both}`);
          expect(worst).toEqual([]);
        });
      }
    }
  }

  it("lays a group out once when the ring of one of its districts changes, then keeps it; other groups stay", () => {
    const model = generateModel({ types: 2_000, seed: 3, members: true });
    const base = buildCity(model);
    const districts = coarseZoning(base.city, "names", 3);
    const zoning: LayoutZoning = { districts };
    const fresh = buildCity(model, { zoning });
    // A district whose group has rings of more than one kind: from its ring to the opposite one.
    const target = [...districts].find(([, r]) => r === "edge")![0];
    const turned = new Map(districts);
    turned.set(target, "core");
    const next = buildCity(model, { plan: fresh.plan, zoning: { districts: turned } });
    expect(checkCity(next.city)).toEqual([]);
    expect(siblingConflicts(next.city)).toBe(0);
    expect(ringProblems(next.city, turned)).toEqual([]);
    // Only the districts of that group move inside their parent (and groups above it may grow); every building keeps
    // its lot in its district.
    const before = planned(fresh.plan);
    const after = planned(next.plan);
    const parentOf = (plan: CityPlan, id: string) => plan.ids[plan.parents[plan.ids.indexOf(id)]!]!;
    const group = parentOf(fresh.plan, target);
    let moved = 0;
    for (const [key, rect] of before) {
      if (after.get(key) === rect) continue;
      const [parent, id] = key.split(">") as [string, string];
      if (parent === group) continue;
      // A group above may grow: its lot keeps its corner.
      const old = rect.split(",");
      const now = after.get(key)?.split(",");
      if (now && now[0] === old[0] && now[1] === old[1]) continue;
      moved++;
      expect(id.startsWith("~") || !parent.startsWith("~n:"), `building ${id} moved in its district`).toBe(true);
    }
    expect(moved).toBeLessThanOrEqual(12);
    // Then settled.
    const again = buildCity(model, { plan: next.plan, zoning: { districts: turned } });
    expect(bytes(again.city)).toBe(bytes(next.city));
  });

  it("fits a city on an old plan to its districts when rings lay them out again", () => {
    // Before, the city kept the field of the old plan, and where its districts came out
    // more compact around a middle, a wide strip of free land stayed in its south and east.
    const model = generateModel({ types: 2_000, seed: 3, members: true });
    const base = buildCity(model);
    const districts = coarseZoning(base.city, "names", 3);
    const zoning: LayoutZoning = { districts };
    const later = buildCity(model, { plan: base.plan, zoning });
    expect(checkCity(later.city)).toEqual([]);
    expect(siblingConflicts(later.city)).toBe(0);
    const c = later.city;
    const l = c.lot;
    let fitted = 0;
    for (let i = 0; i < c.nodeCount; i++) {
      if (c.kind[i] !== NodeKind.City) continue;
      const kids = childrenOf(c, i);
      if (kids.length === 0) continue;
      const right = Math.max(...kids.map((k) => l[k * 4]! + l[k * 4 + 2]!));
      const bottom = Math.max(...kids.map((k) => l[k * 4 + 1]! + l[k * 4 + 3]!));
      const depth = bottom - (l[i * 4 + 1]! + LAYOUT.cityPad);
      // No more free land than a fresh layout leaves: the street around, and the building land in the south.
      expect(l[i * 4]! + l[i * 4 + 2]! - right, c.strings[c.idRef[i]!]).toBeLessThanOrEqual(LAYOUT.cityPad);
      expect(l[i * 4 + 1]! + l[i * 4 + 3]! - bottom, c.strings[c.idRef[i]!]).toBeLessThanOrEqual(LAYOUT.cityPad + Math.max(LAYOUT.cityReserveMin, Math.ceil(depth * LAYOUT.cityReserve)));
      const id = c.strings[c.idRef[i]!]!;
      const was = base.city.strings.indexOf(id);
      const j = [...Array(base.city.nodeCount).keys()].find((k) => base.city.idRef[k] === was)!;
      if (base.city.lot[j * 4 + 2]! * base.city.lot[j * 4 + 3]! > l[i * 4 + 2]! * l[i * 4 + 3]!) fitted++;
    }
    expect(fitted).toBeGreaterThan(5);
    // Then settled.
    expect(bytes(buildCity(model, { plan: later.plan, zoning }).city)).toBe(bytes(later.city));
  });

  it("keeps the group of a district that grows: no new layout of its siblings", () => {
    const model = generateModel({ types: 2_000, seed: 4, members: true });
    const base = buildCity(model);
    const districts = coarseZoning(base.city, "names", 4);
    const zoning: LayoutZoning = { districts };
    const fresh = buildCity(model, { zoning });
    const plain = buildCity(model);
    // The core district with most siblings grows by 40 classes.
    const target = [...districts].find(([, r]) => r === "core")![0];
    const ns = target.slice(target.indexOf("|") + 1);
    const project = model.types.find((t) => t.ns === ns)!;
    const grown = structuredClone(model);
    for (let k = 0; k < 40; k++) grown.types.push({ ...structuredClone(project), id: project.id.replace(/\|.*$/, `|${ns}.Grown${k}`), name: `Grown${k}`, qualifiedName: `${ns}.Grown${k}` });
    const withRings = buildCity(grown, { plan: fresh.plan, zoning });
    const without = buildCity(grown, { plan: plain.plan });
    expect(checkCity(withRings.city)).toEqual([]);
    expect(siblingConflicts(withRings.city)).toBe(0);
    // As stable as the same growth without rings.
    expect(sameShare(fresh.city, withRings.city)).toBeGreaterThanOrEqual(sameShare(plain.city, without.city) - 0.01);
    expect(withRings.report.moved).toBeLessThanOrEqual(without.report.moved + 10);
  });

  it("without rings writes no rings into the plan; the bands stay as a choice", () => {
    const model = generateModel({ types: 600, seed: 1 });
    const base = buildCity(model);
    expect(base.plan.rings).toBeUndefined();
    const districts = coarseZoning(base.city, "names", 1);
    const bands = buildCity(model, { zoning: { districts, ringForm: "bands" } });
    expect(checkCity(bands.city)).toEqual([]);
    expect(siblingConflicts(bands.city)).toBe(0);
    expect(bytes(bands.city)).not.toBe(bytes(buildCity(model, { zoning: { districts } }).city));
    // Switching the form alone does not lay anything out again: the rings are as planned.
    expect(bytes(buildCity(model, { plan: bands.plan, zoning: { districts } }).city)).toBe(bytes(bands.city));
  });

  it("carries the rings through followPlan when a namespace is renamed", () => {
    const model = generateModel({ types: 600, seed: 2 });
    const base = buildCity(model);
    const districts = coarseZoning(base.city, "names", 2);
    const fresh = buildCity(model, { zoning: { districts } });
    const [target, ring] = [...districts][0]!;
    const ns = target.slice(target.indexOf("|") + 1);
    const renamed = structuredClone(model);
    for (const t of renamed.types) {
      if (t.ns !== ns) continue;
      const old = t.id;
      t.ns = `${ns}X`;
      t.qualifiedName = `${t.ns}.${t.name}`;
      t.id = old.replace(/\|.*$/, `|${t.qualifiedName}`);
      for (const e of renamed.edges) {
        if (e.from === old) e.from = t.id;
        if (e.to === old) e.to = t.id;
      }
      for (const m of renamed.members ?? []) if (m.type === old) m.type = t.id;
    }
    const plan = followPlan(fresh.plan, comparisonIndex(compareModels(model, renamed)));
    const newId = target.replace(/\|.*$/, `|${ns}X`);
    const at = plan.ids.indexOf(newId);
    expect(at).toBeGreaterThanOrEqual(0);
    const listed = new Map<number, number>();
    for (let k = 0; k < plan.rings!.length; k += 2) listed.set(plan.rings![k]!, plan.rings![k + 1]!);
    expect(listed.get(at)).toBe(ZONE_RINGS.indexOf(ring));
  });
});
