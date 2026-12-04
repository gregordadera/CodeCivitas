/**
 * Properties of the layout on generated models of several sizes and seeds: the same model gives the same city,
 * nothing overlaps, everything lies inside its parent, and after a small change (a type added, one removed, a member
 * added, a type renamed) at least 98 % of all positions stay the same when the stored city plan is carried forward.
 * Positions are compared lot by lot (x, z, width, depth) per ID; a renamed type is compared under its new ID.
 * The ways are kept with the plan (`CityPlan.ways`): where no lot moves (a type removed or renamed),
 * every way stays point for point. In full, the suite prints how far the lots that moved went (mean, largest, how many
 * more than 100 m) and the share of the ways and of their points that stayed.
 *
 * The suite runs a few cases. `pnpm test:stability` runs many more (sizes up to M, five seeds) and also measures the
 * same changes without a stored plan, which the layout does not promise to keep (reported, not asserted).
 * `CODECIVITAS_SHAPE=layered` runs the same on models of the shape `layered` (`GenerateOptions.shape`).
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
  type BuildResult,
  type CityPackage,
  type Model,
  type TypeNode,
} from "@codecivitas/core";
import { createRandom, siblingConflicts } from "../../core/test/model-builder.js";
import { generateModel, MODEL_SHAPES, type ModelShape } from "../src/generator.js";

const FULL = process.env.CODECIVITAS_STABILITY === "full";
const SHAPE = (process.env.CODECIVITAS_SHAPE ?? "tangled") as ModelShape;
if (!MODEL_SHAPES.includes(SHAPE)) throw new Error(`Unknown CODECIVITAS_SHAPE "${SHAPE}"`);
const SIZES = FULL ? [600, 2_000, 20_000] : [600, 2_000];
const seedsFor = (types: number) => (!FULL ? [1, 2] : types >= 20_000 ? [1, 2] : [1, 2, 3, 4, 5]);
const trialsFor = (types: number) => (!FULL ? 2 : types >= 20_000 ? 4 : 12);
const THRESHOLD = 0.98;

type Change = "add type" | "remove type" | "add member" | "rename type";
const CHANGES: Change[] = ["add type", "remove type", "add member", "rename type"];

interface Changed {
  model: Model;
  /** Old ID → new ID, for a rename. */
  renamed: Map<string, string>;
  what: string;
}

/** Lot of every node by ID. */
function lots(city: CityPackage): Map<string, string> {
  const out = new Map<string, string>();
  for (let i = 0; i < city.nodeCount; i++) out.set(city.strings[city.idRef[i]!]!, city.lot.subarray(i * 4, i * 4 + 4).join(","));
  return out;
}

/** Share of the nodes in both cities (a renamed one under its new ID) whose lot is the same. */
function sameShare(before: CityPackage, after: CityPackage, renamed: Map<string, string>): number {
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

/** Lots that moved (by the corner, a renamed one under its new ID): how many, the metres in all, the largest, how many over `JUMP` metres. */
const JUMP = 100;
function moves(before: CityPackage, after: CityPackage, renamed: Map<string, string>): { moved: number; metres: number; largest: number; jumps: number } {
  const a = lots(before);
  const b = lots(after);
  const out = { moved: 0, metres: 0, largest: 0, jumps: 0 };
  for (const [id, lot] of a) {
    const other = b.get(renamed.get(id) ?? id);
    if (other === undefined || other === lot) continue;
    const [x0, z0] = lot.split(",").map(Number);
    const [x1, z1] = other.split(",").map(Number);
    const d = Math.hypot(x1! - x0!, z1! - z0!);
    out.moved++;
    out.metres += d;
    out.largest = Math.max(out.largest, d);
    if (d > JUMP) out.jumps++;
  }
  return out;
}

/** The ways of a city by what they connect (crossings by their two cities and kind, roads abroad by city and gate), as text. */
function ways(city: CityPackage): Map<string, string> {
  const id = (i: number) => city.strings[city.idRef[i]!]!;
  const out = new Map<string, string>();
  for (const c of cityCrossings(city)) out.set(`c ${id(c.from)} ${id(c.to)} ${c.kind === 4 ? "f" : ""}`, c.path.join(" "));
  const abroad = city.abroad;
  if (abroad) for (const r of abroad.roads) out.set(`r ${id(r.from)} ${abroad.gates[r.gate]!.name} ${abroad.gates[r.gate]!.path ?? ""}`, r.path.join(" "));
  return out;
}

/** Ways in both cities, those that stayed point for point, their points, and the points that stayed. */
function wayShare(before: CityPackage, after: CityPackage): { both: number; same: number; points: number; kept: number } {
  const a = ways(before);
  const b = ways(after);
  const out = { both: 0, same: 0, points: 0, kept: 0 };
  for (const [key, path] of a) {
    const other = b.get(key);
    if (other === undefined) continue;
    out.both++;
    if (other === path) out.same++;
    const points = path.split(" ");
    const there = new Set(other.split(" "));
    out.points += points.length;
    for (const p of points) if (there.has(p)) out.kept++;
  }
  return out;
}

/** A type at the top of its file (no outer type, nothing nested in it, not generic): simple to add beside or rename. */
function plainTypes(model: Model): TypeNode[] {
  const outers = new Set(model.types.map((t) => t.outer).filter((o) => o !== null));
  return model.types.filter((t) => t.outer === null && !outers.has(t.id) && !t.name.includes("<"));
}

function change(model: Model, kind: Change, random: () => number, tag: string): Changed {
  const next = structuredClone(model);
  const pool = plainTypes(next);
  const t = pool[Math.floor(random() * pool.length)]!;
  const renamed = new Map<string, string>();
  switch (kind) {
    case "add type": {
      const shape = next.types[Math.floor(random() * next.types.length)]!;
      const name = `Added${tag}${t.name}`;
      next.types.push({ ...structuredClone(t), id: t.id.replace(/\|.*$/, `|${t.ns}.${name}`), name, qualifiedName: `${t.ns}.${name}`, kind: shape.kind, metrics: { ...shape.metrics } });
      return { model: next, renamed, what: `add ${name} beside ${t.id}` };
    }
    case "remove type": {
      next.types = next.types.filter((x) => x.id !== t.id);
      next.edges = next.edges.filter((e) => e.from !== t.id && e.to !== t.id);
      if (next.members) {
        const gone = new Set(next.members.filter((m) => m.type === t.id).map((m) => m.id));
        next.members = next.members.filter((m) => !gone.has(m.id));
        if (next.memberEdges) next.memberEdges = next.memberEdges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
      }
      return { model: next, renamed, what: `remove ${t.id}` };
    }
    case "add member": {
      const loc = 5 + Math.floor(random() * 40);
      t.metrics = { ...t.metrics, members: t.metrics.members + 1, methods: (t.metrics.methods ?? 0) + 1, loc: t.metrics.loc + loc };
      const name = `Added${tag}`;
      next.members?.push({ id: `${t.id.replace(/^t:/, "m:")}.${name}()`, type: t.id, name, kind: "method", access: "public", file: t.files.length > 0 ? 0 : null, start: 1, end: loc, loc });
      return { model: next, renamed, what: `add member ${name} (${loc} lines) to ${t.id}` };
    }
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
      return { model: next, renamed, what: `rename ${old} to ${name}` };
    }
  }
}

/** The plan carried forward as the server does: through the comparison when IDs changed. */
function nextPlan(before: Model, base: BuildResult, after: Changed) {
  return after.renamed.size === 0 ? base.plan : followPlan(base.plan, comparisonIndex(compareModels(before, after.model)));
}

const bytes = (city: CityPackage) => JSON.stringify(encodeCity(city));

describe("layout stability after a small change", () => {
  for (const types of SIZES) {
    const TRIALS = trialsFor(types);
    for (const seed of seedsFor(types)) {
      it(`${types} types, seed ${seed}: with the plan at least 98 % of the positions stay; valid, no overlap, inside the parents`, { timeout: FULL ? 1_800_000 : 120_000 }, () => {
        const model = generateModel({ types, seed, members: true, shape: SHAPE });
        const base = buildCity(model);
        expect(checkCity(base.city)).toEqual([]);
        expect(siblingConflicts(base.city)).toBe(0);
        // Same model, no plan: the same city, byte for byte.
        expect(bytes(buildCity(model).city)).toBe(bytes(base.city));

        const random = createRandom(seed * 7919 + types);
        const worst: string[] = [];
        const fresh: number[] = [];
        let lowest = 1;
        const moved = { moved: 0, metres: 0, largest: 0, jumps: 0 };
        const kept = { both: 0, same: 0, points: 0, kept: 0 };
        for (const kind of CHANGES) {
          for (let k = 0; k < TRIALS; k++) {
            const after = change(model, kind, random, `${k}`);
            const next = buildCity(after.model, { plan: nextPlan(model, base, after) });
            const share = sameShare(base.city, next.city, after.renamed);
            lowest = Math.min(lowest, share);
            const m = moves(base.city, next.city, after.renamed);
            moved.moved += m.moved;
            moved.metres += m.metres;
            moved.largest = Math.max(moved.largest, m.largest);
            moved.jumps += m.jumps;
            const w = wayShare(base.city, next.city);
            for (const k of ["both", "same", "points", "kept"] as const) kept[k] += w[k];
            // Where no lot moves, no way does.
            if (kind === "remove type" || kind === "rename type") expect(w.same, `${after.what}: ways kept`).toBe(w.both);
            if (share < THRESHOLD) worst.push(`${kind}: ${after.what}: ${(share * 100).toFixed(2)} %`);
            expect(checkCity(next.city), after.what).toEqual([]);
            expect(siblingConflicts(next.city), after.what).toBe(0);
            // A renamed type keeps its own lot.
            for (const [old, now] of after.renamed) expect(lots(next.city).get(now), after.what).toBe(lots(base.city).get(old));
            // The plan of the new city reproduces it.
            if (k === 0) expect(bytes(buildCity(after.model, { plan: next.plan }).city), after.what).toBe(bytes(next.city));
            if (FULL) fresh.push(sameShare(base.city, buildCity(after.model).city, after.renamed));
          }
        }
        if (FULL && fresh.length > 0) {
          const sorted = [...fresh].sort((a, b) => a - b);
          console.log(`${types} types, seed ${seed}: with the plan lowest ${(lowest * 100).toFixed(2)} %; without a plan: lowest ${(sorted[0]! * 100).toFixed(1)} %, median ${(sorted[sorted.length >> 1]! * 100).toFixed(1)} %, below 98 % in ${fresh.filter((s) => s < THRESHOLD).length} of ${fresh.length}`);
          console.log(`  moved with the plan: ${moved.moved} lots, mean ${(moved.moved > 0 ? moved.metres / moved.moved : 0).toFixed(1)} m, largest ${moved.largest.toFixed(0)} m, ${moved.jumps} over ${JUMP} m; ways kept ${((kept.same / Math.max(1, kept.both)) * 100).toFixed(2)} % of ${kept.both}, points kept ${((kept.kept / Math.max(1, kept.points)) * 100).toFixed(2)} %`);
        }
        expect(worst).toEqual([]);
      });
    }
  }

  // An earlier finding, kept: a class as large as TenantCache entering its hemmed-in district
  // used to move the districts below, then one building of the field. The wider field of metric ccl-5 leaves a compatible
  // lot free, so no known lot moves now.
  it.skipIf(SHAPE !== "tangled")("known case: adding a class beside TenantCache (600 types, seed 1) keeps 98 % with the plan", () => {
    const model = generateModel({ types: 600, seed: 1, members: true });
    const base = buildCity(model);
    const t = model.types.find((x) => x.id === "t:Sample.Notifications.Core|Sample.Notifications.Core.Internal.TenantCache")!;
    const name = `Added${t.name}`;
    const changed: Model = { ...model, types: [...model.types, { ...t, id: t.id.replace(/\|.*$/, `|${t.ns}.${name}`), name, qualifiedName: `${t.ns}.${name}` }] };
    const next = buildCity(changed, { plan: base.plan });
    expect(next.report.relaid).toEqual([]);
    expect(next.report.extended).toEqual([]);
    expect(next.report.moved).toBe(0);
    expect(sameShare(base.city, next.city, new Map())).toBeGreaterThanOrEqual(THRESHOLD);
    expect(checkCity(next.city)).toEqual([]);
    expect(siblingConflicts(next.city)).toBe(0);
    // The plan of the new city reproduces it.
    expect(bytes(buildCity(changed, { plan: next.plan }).city)).toBe(bytes(next.city));
  });
});
