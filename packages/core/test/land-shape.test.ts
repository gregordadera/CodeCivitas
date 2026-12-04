import { describe, expect, it } from "vitest";
import { buildCity, checkCity, Flag, LAYOUT, lotOf, NodeKind, type CityPackage } from "@codecivitas/core";
import { packRanks, type RankItem } from "../src/layout/pack.js";
import { landscapeProblems } from "./landscape-check.js";
import {
  createRandom,
  makeModel,
  nodeIndex,
  siblingConflicts,
  type EdgeSpec,
  type ProjectSpec,
  type TypeSpec,
} from "./model-builder.js";

/**
 * The shape of the land and of regions. Every rank was a band of its own as long as the land stayed
 * less than three times deeper than wide, the test zone always lay in the north, and every band was centred. A solution
 * of a few projects per rank (a long dependency chain) with a test project about as large as all others together became
 * a strip of 1 : 2.5 with half of the land empty beside the narrow bands. Now `packRanks` takes, per zone, the strict
 * form or the skyline form (the ranks share the land, the south edge of a city never south of that of a city of lower
 * rank) at the width that packs best, and the tests north or east of the others.
 */

const GAP = 20;

/** Items of random size and rank, sorted as `packRanks` wants them: zone, rank. */
function randomItems(seed: number): RankItem[] {
  const random = createRandom(seed);
  const n = 2 + Math.floor(random() * 24);
  const tests = random() < 0.6 ? Math.floor(random() * 5) : 0;
  const items: RankItem[] = [];
  let rank = 0;
  for (let i = 0; i < n + tests; i++) {
    const zone = i >= n ? 1 : 0;
    if (i === n) rank = 0;
    if (random() < 0.45) rank++;
    const big = random() < 0.15 ? 6 : 1;
    items.push({ w: Math.round((20 + random() * 120) * big), d: Math.round((20 + random() * 120) * big), zone, rankSum: rank, rankCount: 1 });
  }
  return items;
}

/** The checks every packing of `packRanks` has to pass. */
function checkPacking(items: readonly RankItem[], x: number[], z: number[], size: { w: number; d: number }): void {
  const n = items.length;
  for (let i = 0; i < n; i++) {
    const a = items[i]!;
    expect(x[i]! >= 0 && z[i]! >= 0 && x[i]! + a.w <= size.w && z[i]! + a.d <= size.d, `item ${i} inside`).toBe(true);
    for (let j = i + 1; j < n; j++) {
      const b = items[j]!;
      const gap = a.zone === b.zone ? GAP : 2 * GAP;
      const apart = x[i]! + a.w + gap <= x[j]! || x[j]! + b.w + gap <= x[i]! || z[i]! + a.d + gap <= z[j]! || z[j]! + b.d + gap <= z[i]!;
      expect(apart, `items ${i} and ${j} apart`).toBe(true);
      // Rank never decreases from south to north: the south edge of a higher rank is never further south.
      if (a.zone === b.zone && b.rankSum > a.rankSum) expect(z[j]! + b.d, `rank of ${j} not south of ${i}`).toBeLessThanOrEqual(z[i]! + a.d);
    }
  }
  // The test zone lies apart from the others as a whole: north of all of them, or east of all of them.
  const regular = items.map((_, i) => i).filter((i) => items[i]!.zone === 0);
  const tests = items.map((_, i) => i).filter((i) => items[i]!.zone === 1);
  if (regular.length > 0 && tests.length > 0) {
    const north = Math.max(...tests.map((i) => z[i]! + items[i]!.d)) + 2 * GAP <= Math.min(...regular.map((i) => z[i]!));
    const east = Math.min(...tests.map((i) => x[i]!)) >= Math.max(...regular.map((i) => x[i]! + items[i]!.w)) + 2 * GAP;
    expect(north || east, "tests apart").toBe(true);
  }
}

function pack(items: readonly RankItem[]): { x: number[]; z: number[]; size: { w: number; d: number } } {
  const x = new Array<number>(items.length).fill(0);
  const z = new Array<number>(items.length).fill(0);
  const size = packRanks(items, GAP, x, z);
  return { x, z, size };
}

describe("packRanks", () => {
  it("keeps every item apart, rank never decreasing northwards and the tests apart, on 400 random lands", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const items = randomItems(seed);
      const { x, z, size } = pack(items);
      checkPacking(items, x, z, size);
      // Deterministic.
      const again = pack(items);
      expect(again.x).toEqual(x);
      expect(again.z).toEqual(z);
    }
  });

  it("does not make a strip of a long chain of unequal items: near the aspect of the land, little land empty", () => {
    // Ranks 0..6 with one to three items each, a deep one among shallow ones; no tests.
    const sizes = [[290, 280], [100, 130], [580, 580], [450, 430], [50, 70], [380, 340], [350, 300], [460, 380], [100, 100], [180, 140], [120, 120]];
    const ranks = [0, 1, 2, 3, 3, 3, 4, 4, 5, 5, 5];
    const items = sizes.map(([w, d], i): RankItem => ({ w: w!, d: d!, zone: 0, rankSum: ranks[i]!, rankCount: 1 }));
    const { x, z, size } = pack(items);
    checkPacking(items, x, z, size);
    const aspect = size.w / size.d;
    expect(aspect).toBeGreaterThan(1 / LAYOUT.landAspect);
    expect(aspect).toBeLessThan(2 * LAYOUT.landAspect);
    const used = items.reduce((s, it) => s + (it.w + GAP) * (it.d + GAP), 0);
    expect(used / ((size.w + GAP) * (size.d + GAP))).toBeGreaterThan(0.75);
  });

  it("puts a test zone about as large as the others east of them, and a small one north", () => {
    const regular = [[300, 280], [120, 130], [580, 580], [450, 430], [380, 340], [460, 380]].map(([w, d], i): RankItem => ({ w: w!, d: d!, zone: 0, rankSum: i, rankCount: 1 }));
    const large = [...regular, { w: 840, d: 930, zone: 1, rankSum: 9, rankCount: 1 }, { w: 330, d: 300, zone: 1, rankSum: 9, rankCount: 1 }];
    const east = pack(large);
    checkPacking(large, east.x, east.z, east.size);
    expect(east.x[6]!).toBeGreaterThanOrEqual(Math.max(...regular.map((r, i) => east.x[i]! + r.w)) + 2 * GAP);
    // In the east the test zone hangs from the north, the others keep to the south.
    expect(Math.min(east.z[6]!, east.z[7]!)).toBe(0);
    expect(Math.max(...regular.map((r, i) => east.z[i]! + r.d))).toBe(east.size.d);

    const small = [...regular, { w: 60, d: 50, zone: 1, rankSum: 9, rankCount: 1 }];
    const north = pack(small);
    checkPacking(small, north.x, north.z, north.size);
    expect(north.z[6]! + 50 + 2 * GAP).toBeLessThanOrEqual(Math.min(...regular.map((_, i) => north.z[i]!)));
  });

  it("keeps the strict form, a band per rank, where the ranks fill their bands", () => {
    // Three ranks of three equal items each: bands are as good as it gets.
    const items = Array.from({ length: 9 }, (_, i): RankItem => ({ w: 60, d: 40, zone: 0, rankSum: Math.floor(i / 3), rankCount: 1 }));
    const { x, z, size } = pack(items);
    checkPacking(items, x, z, size);
    // Every item of a higher rank lies north of every item of a lower one.
    for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) if (items[j]!.rankSum > items[i]!.rankSum) expect(z[j]! + 40 + GAP).toBeLessThanOrEqual(z[i]!);
  });
});

// A solution like a real one that became a strip: thirteen projects without solution folders in a chain of seven ranks,
// one of them far larger than the others, and a test project about as large as all others together (880 types against
// 904). Until metric ccl-6 it had 680, which now puts the tests north: for this solution north and east score nearly
// alike, and every size from 840 to 920 puts them east.
const chain: { name: string; types: number; ns: number; uses: string[]; test?: boolean; folder?: string }[] = [
  { name: "App.Contracts", types: 80, ns: 6, uses: [] },
  { name: "App.Core", types: 7, ns: 2, uses: ["App.Contracts"] },
  { name: "App.Application", types: 300, ns: 8, uses: ["App.Core"] },
  { name: "App.Analysis", types: 150, ns: 7, uses: ["App.Application"] },
  { name: "App.Infrastructure", types: 110, ns: 8, uses: ["App.Application"] },
  { name: "App.Composition", types: 3, ns: 1, uses: ["App.Analysis", "App.Infrastructure"] },
  { name: "App.Mcp", types: 115, ns: 4, uses: ["App.Composition"] },
  { name: "App.UI", types: 105, ns: 12, uses: ["App.Composition"] },
  { name: "App.Console", types: 8, ns: 2, uses: ["App.Mcp"] },
  { name: "App.UI.Gallery", types: 15, ns: 3, uses: ["App.UI"] },
  { name: "App.Probes", types: 11, ns: 1, uses: ["App.Mcp"], folder: "Probes" },
  { name: "App.Tests", types: 880, ns: 16, uses: ["App.Console", "App.UI.Gallery"], test: true },
  { name: "App.UI.Tests", types: 105, ns: 3, uses: ["App.UI.Gallery"], test: true },
];

function chainModel() {
  const projects: ProjectSpec[] = chain.map((p) => ({ name: p.name, isTest: p.test ?? false, folder: p.folder ?? null }));
  const types: TypeSpec[] = chain.flatMap((p) => Array.from({ length: p.types }, (_, i) => ({ project: p.name, ns: `${p.name}.N${i % p.ns}`, name: `T${i}`, members: 2 + ((i * 7) % 23) })));
  const edges: EdgeSpec[] = chain.flatMap((p) => p.uses.map((u, k): EdgeSpec => [`${p.name}|${p.name}.N0.T${k}`, `${u}|${u}.N0.T0`, "call", 20]));
  return makeModel(projects, types, edges);
}

describe("a solution shaped like a long dependency chain with a large test project", () => {
  const model = chainModel();
  const built = buildCity(model);
  const { city } = built;
  const at = nodeIndex(city);
  const lot = (id: string) => Array.from(lotOf(city, at.get(id)!));
  const [, , landW, landD] = lot("~root");

  it("is a valid city", () => {
    expect(checkCity(city)).toEqual([]);
    expect(landscapeProblems(city)).toEqual([]);
    expect(siblingConflicts(city)).toBe(0);
  });

  it("is wider than deep and near the aspect of the land, not a strip", () => {
    expect(landW / landD).toBeGreaterThan(1);
    expect(landW / landD).toBeLessThan(2 * LAYOUT.landAspect);
  });

  it("covers more of the land with cities (before: 38 % of a land of 712 × 1761 m)", () => {
    const covered = cityArea(city) / (landW * landD);
    expect(covered).toBeGreaterThan(0.45);
  });

  it("keeps the order of the ranks: a city never lies further south than one it depends on", () => {
    // The tests are a zone of their own, apart from the ranks of the others.
    for (const p of chain) {
      if (p.folder || p.test) continue;
      const [, z, , d] = lot(`p:${p.name}`);
      for (const u of p.uses) {
        if (chain.find((c) => c.name === u)!.folder) continue;
        const [, uz, , ud] = lot(`p:${u}`);
        expect(z + d, `${p.name} not south of ${u}`).toBeLessThanOrEqual(uz + ud);
      }
    }
  });

  it("puts the tests apart, east of the others", () => {
    const tests = chain.filter((p) => p.test).map((p) => lot(`p:${p.name}`));
    const others = [...chain.filter((p) => !p.test && !p.folder).map((p) => lot(`p:${p.name}`)), lot("~r:Probes")];
    const eastOfOthers = Math.max(...others.map(([x, , w]) => x! + w!));
    for (const [x] of tests) expect(x!).toBeGreaterThanOrEqual(eastOfOthers + 2 * LAYOUT.landGap);
    for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.City && chain.find((p) => `p:${p.name}` === city.strings[city.idRef[i]!])?.test) expect(city.flags[i]! & Flag.Test).toBeTruthy();
  });

  it("keeps every lot when laid out again with its own plan", () => {
    const again = buildCity(model, { plan: built.plan });
    expect(again.report.moved).toBe(0);
    expect(Array.from(again.city.lot)).toEqual(Array.from(city.lot));
  });
});

function cityArea(city: CityPackage): number {
  let area = 0;
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.City) area += city.lot[i * 4 + 2]! * city.lot[i * 4 + 3]!;
  return area;
}
