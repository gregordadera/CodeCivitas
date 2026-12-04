import { describe, expect, it } from "vitest";
import { buildCity, checkCity, cityCrossings, NodeKind, type CityPackage } from "@codecivitas/core";
import { packRanks, type OuterShape, type RankItem, type Size } from "../src/layout/pack.js";
import { shortcut } from "../src/layout/landscape.js";
import { generateModel, PRESETS } from "../../sample/src/generator.js";
import { landscapeProblems } from "./landscape-check.js";
import { siblingConflicts } from "./model-builder.js";

/**
 * Layout remainders III.
 *
 * Empty corners beside a narrow test region: a region was packed for its own shape before its parent placed it, so the
 * test region of a solution with folders lay as a block in the north of a much wider region of the others, and the
 * corners beside it stayed empty (L: 15 to 20 % of the land). A region laid out fresh now packs once more for the
 * zone beside it where it is the whole of its zone (`RankItem.refit`), and keeps that shape where the land packs better
 * and becomes no larger.
 *
 * More corners in the ways since the land packs closer (+29 %): the grid search counts the corners still to
 * come, weighs the distance to the goal less, and `shortcut` takes out corners a way does not need where it becomes no
 * longer.
 */

const GAP = 20;

/** A stand-in for a region: its items as a grid of square blocks, packed at any width; `kept` counts `keep`. */
function region(blocks: number, side: number): { refit: NonNullable<RankItem["refit"]>; kept: Size[]; shapes: Size[] } {
  const shapes: Size[] = [];
  for (let perRow = 1; perRow <= blocks; perRow++) {
    const rows = Math.ceil(blocks / perRow);
    shapes.push({ w: perRow * side + (perRow - 1) * GAP, d: rows * side + (rows - 1) * GAP });
  }
  const kept: Size[] = [];
  const refit = (outer: OuterShape) => {
    let best = shapes[0]!;
    let bestScore = Infinity;
    for (const s of shapes) {
      const score = outer.score(s.w, s.d);
      if (score < bestScore) {
        bestScore = score;
        best = s;
      }
    }
    return { size: best, keep: () => void kept.push(best) };
  };
  return { refit, kept, shapes };
}

function pack(items: readonly RankItem[]): { x: number[]; z: number[]; size: Size } {
  const x = new Array<number>(items.length).fill(0);
  const z = new Array<number>(items.length).fill(0);
  const size = packRanks(items, GAP, x, z);
  return { x, z, size };
}

describe("packRanks with a zone that can take another shape", () => {
  // The others: one wide region. The tests: twelve blocks of 100, packed as a square block of 4 × 3 for themselves.
  const wide = (): RankItem => ({ w: 1600, d: 900, zone: 0, rankSum: 0, rankCount: 1 });
  const tests = (r: ReturnType<typeof region>): RankItem => ({ ...r.shapes[3]!, zone: 1, rankSum: 0, rankCount: 1, refit: r.refit });

  it("packs the test region as wide as the region beside it, so no corners stay empty, and keeps that shape", () => {
    const r = region(12, 100);
    const plain = pack([wide(), { ...r.shapes[3]!, zone: 1, rankSum: 0, rankCount: 1 }]);
    const items = [wide(), tests(r)];
    const fitted = pack(items);
    expect(fitted.size.w * fitted.size.d).toBeLessThan(plain.size.w * plain.size.d);
    // Kept once, and the item carries the size it kept.
    expect(r.kept).toHaveLength(1);
    expect({ w: items[1]!.w, d: items[1]!.d }).toEqual(r.kept[0]);
    // North of the others and no wider than they are: the corners beside it are filled.
    expect(fitted.z[1]! + items[1]!.d).toBeLessThanOrEqual(fitted.z[0]!);
    expect(items[1]!.w).toBeLessThanOrEqual(1600);
    expect(items[1]!.w).toBeGreaterThan(1200);
  });

  it("keeps the shape it has where no other packs the land better or the land would become larger", () => {
    // Already as wide as the others: nothing to gain.
    const r = region(12, 100);
    const items: RankItem[] = [{ w: 520, d: 900, zone: 0, rankSum: 0, rankCount: 1 }, { ...r.shapes[3]!, zone: 1, rankSum: 0, rankCount: 1, refit: r.refit }];
    const before = pack([{ ...items[0]! }, { ...r.shapes[3]!, zone: 1, rankSum: 0, rankCount: 1 }]);
    const after = pack(items);
    expect(after.size.w * after.size.d).toBeLessThanOrEqual(before.size.w * before.size.d);
    if (r.kept.length === 0) {
      expect(after).toEqual(before);
      expect({ w: items[1]!.w, d: items[1]!.d }).toEqual(r.shapes[3]);
    }
  });

  it("is deterministic", () => {
    const a = region(12, 100);
    const b = region(12, 100);
    expect(pack([wide(), tests(a)])).toEqual(pack([wide(), tests(b)]));
  });
});

/** Share of the land (inside its pad) that its children cover. */
function landCover(city: CityPackage): number {
  let cover = 0;
  for (let i = 1; i < city.nodeCount; i++) if (city.parent[i] === 0) cover += city.lot[i * 4 + 2]! * city.lot[i * 4 + 3]!;
  return cover / (city.lot[2]! * city.lot[3]!);
}

function lots(city: CityPackage): string[] {
  const out: string[] = [];
  for (let i = 0; i < city.nodeCount; i++) out.push(`${city.strings[city.idRef[i]!]} ${Array.from(city.lot.subarray(i * 4, i * 4 + 4)).join(",")}`);
  return out;
}

describe("a solution with folders: the test region fills the land beside the others", () => {
  // Before: the region of the tests a block in the north, M seed 2 covered 75 % of its land, S seed 1 63 %.
  for (const [preset, seed, least] of [
    ["M", 2, 0.88],
    ["S", 1, 0.7],
  ] as const) {
    it(`preset ${preset}, seed ${seed}: land covered, lots sound, the plan gives the same lots`, { timeout: 120_000 }, () => {
      const model = generateModel({ ...PRESETS[preset], seed });
      const built = buildCity(model);
      const { city } = built;
      expect(landCover(city)).toBeGreaterThan(least);
      expect(checkCity(city)).toEqual([]);
      expect(siblingConflicts(city)).toBe(0);
      expect(landscapeProblems(city)).toEqual([]);
      // Every child of a region lies inside it.
      for (let i = 1; i < city.nodeCount; i++) {
        const p = city.parent[i]!;
        if (city.kind[p] !== NodeKind.Region) continue;
        const [x, z, w, d] = [city.lot[i * 4]!, city.lot[i * 4 + 1]!, city.lot[i * 4 + 2]!, city.lot[i * 4 + 3]!];
        const [px, pz, pw, pd] = [city.lot[p * 4]!, city.lot[p * 4 + 1]!, city.lot[p * 4 + 2]!, city.lot[p * 4 + 3]!];
        expect(x >= px && z >= pz && x + w <= px + pw && z + d <= pz + pd, `child ${i} inside region ${p}`).toBe(true);
      }
      // The plan written for the region in its new shape lays the city out again as it was.
      const again = buildCity(model, { plan: built.plan });
      expect(lots(again.city)).toEqual(lots(city));
      expect(again.report.moved).toBe(0);
    });
  }
});

describe("shortcut", () => {
  // A leaves southwards, B is entered from the north; between them a stair of four corners on free land.
  const a = { x0: -20, z0: -40, x1: 20, z1: 0 };
  const b = { x0: 100, z0: 120, x1: 140, z1: 160 };
  const bounds = { x0: -100, z0: -100, x1: 300, z1: 300 };
  const stair = [0, 0, 0, 30, 40, 30, 40, 60, 120, 60, 120, 120];
  const length = (p: readonly number[]): number => {
    let l = 0;
    for (let k = 2; k < p.length; k += 2) l += Math.abs(p[k]! - p[k - 2]!) + Math.abs(p[k + 1]! - p[k - 1]!);
    return l;
  };

  it("takes the stair down to the corners the way needs, no longer, from the same start to the same end", () => {
    const way = shortcut(stair, a, b, [], bounds, 4, [0, -20], [120, 140], [], [], null);
    expect(way.length / 2 - 2).toBe(2);
    expect(length(way)).toBe(length(stair));
    expect(way.slice(0, 2)).toEqual([0, 0]);
    expect(way.slice(-2)).toEqual([120, 120]);
    // The first stretch still heads south out of a, the last one south into b.
    expect(way[2]).toBe(0);
    expect(way[3]!).toBeGreaterThan(0);
    expect(way[way.length - 4]).toBe(120);
  });

  it("keeps the stair where every shape with fewer corners runs through a box", () => {
    // One box across x 0 between z 30 and 60 (the shape via 0,60), one across z 30 between x 40 and 120 (via 120,30).
    const boxes = [
      { x0: -10, z0: 38, x1: 10, z1: 52 },
      { x0: 60, z0: 20, x1: 80, z1: 52 },
    ];
    expect(shortcut(stair, a, b, boxes, bounds, 4, [0, -20], [120, 140], [], [], null)).toEqual(stair);
    // With only the first box, the way goes round it on the other shape.
    const way = shortcut(stair, a, b, boxes.slice(0, 1), bounds, 4, [0, -20], [120, 140], [], [], null);
    expect(way).toEqual([0, 0, 0, 30, 120, 30, 120, 120]);
  });

  it("leaves a way without a corner it does not need as it is", () => {
    const way = [0, 0, 0, 60, 120, 60, 120, 120];
    expect(shortcut(way, a, b, [], bounds, 4, [0, -20], [120, 140], [], [], null)).toEqual(way);
  });
});

describe("the ways of a solution without folders", () => {
  it("preset S, seed 1, without folders: fewer corners, no problems", { timeout: 120_000 }, () => {
    const model = generateModel({ ...PRESETS.S, seed: 1 });
    for (const p of model.projects) delete (p as { folder?: string }).folder;
    const { city } = buildCity(model);
    expect(landscapeProblems(city)).toEqual([]);
    let corners = 0;
    for (const crossing of cityCrossings(city)) corners += Math.max(0, crossing.path.length - 2);
    // Before: 317 corners in 150 ways.
    expect(corners).toBeLessThan(300);
  });
});
