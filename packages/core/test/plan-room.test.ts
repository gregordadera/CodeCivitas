import { describe, expect, it } from "vitest";
import { buildCity, checkCity, encodeCity, type CityPackage, type Model, type TypeNode } from "@codecivitas/core";
import { generateModel } from "../../sample/src/generator.js";
import { makeModel, siblingConflicts, type TypeSpec } from "./model-builder.js";

/**
 * A class too large for every free lot of its district, carried forward with the plan. Before, the
 * building field always got a strip in the south, and whatever stood below it moved south, up to whole districts with
 * all their buildings (a fifth of a small city). Now a strip that moves nothing comes first (south where the land
 * below is free, else east on free land of the district), then a few buildings of the field make room, if that moves
 * fewer lots than the strip.
 */

/** Lot of every node by ID. */
function lots(city: CityPackage): Map<string, string> {
  const out = new Map<string, string>();
  for (let i = 0; i < city.nodeCount; i++) out.set(city.strings[city.idRef[i]!]!, city.lot.subarray(i * 4, i * 4 + 4).join(","));
  return out;
}

/** The model with a class of the size of the largest class added beside `beside`. */
function withLargeClass(model: Model, beside: string): { model: Model; id: string } {
  const t = model.types.find((x) => x.id === beside)!;
  const largest = model.types.filter((x) => x.outer === null && !x.name.includes("<")).reduce((a, b) => (b.metrics.members > a.metrics.members ? b : a));
  const name = `Large${t.name}`;
  const id = t.id.replace(/\|.*$/, `|${t.ns}.${name}`);
  const added: TypeNode = { ...structuredClone(t), id, name, qualifiedName: `${t.ns}.${name}`, kind: "class", metrics: { ...largest.metrics } };
  return { model: { ...model, types: [...model.types, added] }, id };
}

function carried(types: number, seed: number, beside: string) {
  const model = generateModel({ types, seed, members: true });
  const base = buildCity(model);
  const changed = withLargeClass(model, beside);
  const next = buildCity(changed.model, { plan: base.plan });
  const before = lots(base.city);
  const after = lots(next.city);
  const moved = [...before].filter(([id, lot]) => after.get(id) !== lot).map(([id]) => id);
  return { base, next, changed, moved, before, after };
}

const bytes = (city: CityPackage) => JSON.stringify(encodeCity(city));

describe("a large class in a district without a free lot for it", () => {
  it("uses the extra land between buildings before anything has to move", () => {
    const { next, changed, moved, after } = carried(600, 2, "t:Sample.Payments.Core|Sample.Payments.Core.Models.PolicyFactory");
    expect(next.report.relaid).toEqual([]);
    expect(next.report.extended).toEqual([]);
    expect(moved).toEqual([]);
    expect(after.get(changed.id)).toBeDefined();
    expect(checkCity(next.city)).toEqual([]);
    expect(siblingConflicts(next.city)).toBe(0);
    expect(bytes(buildCity(changed.model, { plan: next.plan }).city)).toBe(bytes(next.city));
  });

  it("gets a strip in the east of its field where the district has free land there: nothing moves", () => {
    const { next, changed, moved } = carried(600, 1, "t:Sample.Media.Core|Sample.Media.Core.AddressSnapshot");
    expect(next.report.relaid).toEqual([]);
    expect(moved).toEqual([]);
    expect(checkCity(next.city)).toEqual([]);
    expect(siblingConflicts(next.city)).toBe(0);
    expect(bytes(buildCity(changed.model, { plan: next.plan }).city)).toBe(bytes(next.city));
  });

  // The strip in the east where the district widens, and districts beside the field that give way.
  it("widens its district and the groups around it on free land in the east where the strip in the south would push the districts below", () => {
    const { next, changed, moved, before, after } = carried(600, 8, "t:Sample.Payments.Core|Sample.Payments.Core.Storage.UploadMapper");
    expect(next.report.relaid).toEqual([]);
    expect(moved.sort()).toEqual([
      "p:Sample.Payments.Core",
      "~n:p:Sample.Payments.Core|Sample.Payments.Core",
      "~n:p:Sample.Payments.Core|Sample.Payments.Core.Storage",
      "~r:src",
      "~r:src/Payments",
      "~root",
    ]);
    // They only widen: corner and depth stay.
    for (const id of moved) {
      const [x0, z0, , d0] = before.get(id)!.split(",").map(Number);
      const [x1, z1, w1, d1] = after.get(id)!.split(",").map(Number);
      expect([x1, z1, d1]).toEqual([x0, z0, d0]);
      expect(w1).toBeGreaterThan(Number(before.get(id)!.split(",")[2]));
    }
    expect(after.get(changed.id)).toBeDefined();
    expect(checkCity(next.city)).toEqual([]);
    expect(siblingConflicts(next.city)).toBe(0);
    expect(bytes(buildCity(changed.model, { plan: next.plan }).city)).toBe(bytes(next.city));
  });

  it("lets a lighter district beside the field give way where it finds free land in its parent, instead of pushing the districts below", () => {
    // Before: the strip in the south pushed two districts with 25 buildings 23 m south, and the groups above grew (28 lots).
    const { next, changed, moved } = carried(600, 1, "t:Sample.Media.Infrastructure|Sample.Media.Infrastructure.CouponMapper");
    expect(next.report.relaid).toEqual([]);
    expect(next.report.extended).toEqual([]);
    // Only the district that gave way, with its six buildings.
    expect(moved).toHaveLength(7);
    for (const id of moved) expect(id.includes("|Sample.Media.Infrastructure.Caching"), id).toBe(true);
    expect(checkCity(next.city)).toEqual([]);
    expect(siblingConflicts(next.city)).toBe(0);
    expect(bytes(buildCity(changed.model, { plan: next.plan }).city)).toBe(bytes(next.city));
  });

  it("keeps building land in the field: a second and a third new class after it find a lot, the district is not laid out again", () => {
    const model = generateModel({ types: 600, seed: 4, members: true });
    const base = buildCity(model);
    const t = model.types.find((x) => x.id === "t:Sample.Orders.Core|Sample.Orders.Core.Mapping.RefundEventPublisher")!;
    const shapes = [model.types[17]!, model.types.reduce((a, b) => (b.metrics.members > a.metrics.members ? b : a)), model.types[3]!];
    const added = shapes.map((shape, k) => ({ ...structuredClone(t), id: t.id.replace(/\|.*$/, `|${t.ns}.Three${k}`), name: `Three${k}`, qualifiedName: `${t.ns}.Three${k}`, kind: shape.kind, metrics: { ...shape.metrics } }));
    const next = buildCity({ ...model, types: [...model.types, ...added] }, { plan: base.plan });
    expect(next.report.relaid).toEqual([]);
    expect(checkCity(next.city)).toEqual([]);
    expect(siblingConflicts(next.city)).toBe(0);
  });
});

describe("thousands of new large classes in a district of thousands, carried forward with the plan", () => {
  // The search for a free lot looked at every lot along every building of the field again for each
  // new building, and in a full field nearly all of them are taken (6,000 buildings and 1,500 new ones: 52 million
  // looks, about 5 s). A lot found taken stays taken while buildings are only added, so it is not looked at again; the
  // city comes out byte for byte the same (checked against the old code on 315 cases), in about 0.2 s.
  function bigDistrict(n: number): Model {
    const types: TypeSpec[] = [];
    for (let i = 0; i < n; i++) types.push({ project: "A", ns: "A.Big", name: `C${i}`, members: i % 50 === 0 ? 2 : 400, loc: 50 + (i % 300) });
    for (let i = 0; i < 400; i++) types.push({ project: "A", ns: `A.Z${i % 8}`, name: `D${i}`, members: 5, loc: 40 });
    return makeModel([{ name: "A" }], types, []);
  }

  it("lays them out in well under a second, valid and settled", () => {
    const model = bigDistrict(6_000);
    const base = buildCity(model);
    const t = model.types.find((x) => x.ns === "A.Big")!;
    const grown = structuredClone(model);
    for (let k = 0; k < 1_500; k++) {
      const name = `Huge${k}`;
      grown.types.push({ ...structuredClone(t), id: t.id.replace(/\|.*$/, `|A.Big.${name}`), name, qualifiedName: `A.Big.${name}`, metrics: { loc: 5_000, members: 400 + 37 * k } });
    }
    const start = performance.now();
    const next = buildCity(grown, { plan: base.plan });
    const ms = performance.now() - start;
    // About 0.4 s alone (0.2 s when this was written; the yards of layout ccl-6 made it 0.7 s, a lot remembered once
    // brought it back to 0.4 s, 2026-12-03), up to about 1.8 s while the whole suite runs in parallel. The bound
    // catches the old search (about 5 s), not the load of the machine.
    expect(ms).toBeLessThan(2_500);
    expect(next.report.relaid).toEqual([]);
    expect(checkCity(next.city)).toEqual([]);
    expect(siblingConflicts(next.city)).toBe(0);
    expect(bytes(buildCity(grown, { plan: next.plan }).city)).toBe(bytes(next.city));
  });
});
