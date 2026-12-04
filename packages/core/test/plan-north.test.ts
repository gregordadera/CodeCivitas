import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkCity,
  encodeCity,
  NodeKind,
  type CityPackage,
  type LayoutZoning,
  type Model,
  type TypeNode,
  type ZoneRing,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "../../sample/src/generator.js";
import { siblingConflicts } from "./model-builder.js";

/**
 * Growth to the north. A class too large for every free lot of its district gets a strip in its
 * building field. Before, the strip went south (or east), and whatever stood below moved south; where the groups up the
 * line had no free land there, whole districts moved, or a grown region jumped to free land of its parent (+853 m with
 * all its 1,195 lots). Now the strip may go north instead where that moves fewer lots (`northCost`): the field and
 * everything in it keep their place, the groups up the line grow north into free land (a street may narrow to half its
 * width), and only their own lots change.
 */

/** Lot of every node by ID. */
function lots(city: CityPackage): Map<string, string> {
  const out = new Map<string, string>();
  for (let i = 0; i < city.nodeCount; i++) out.set(city.strings[city.idRef[i]!]!, city.lot.subarray(i * 4, i * 4 + 4).join(","));
  return out;
}

const bytes = (city: CityPackage) => JSON.stringify(encodeCity(city));

/** The model with a class of the size of the largest class added beside `beside`. */
function withLargeClass(model: Model, beside: string, tag = "Large"): { model: Model; id: string } {
  const t = model.types.find((x) => x.id === beside)!;
  const largest = model.types.filter((x) => x.outer === null && !x.name.includes("<")).reduce((a, b) => (b.metrics.members > a.metrics.members ? b : a));
  const name = `${tag}${t.name}`;
  const id = t.id.replace(/\|.*$/, `|${t.ns}.${name}`);
  const added: TypeNode = { ...structuredClone(t), id, name, qualifiedName: `${t.ns}.${name}`, kind: "class", metrics: { ...largest.metrics } };
  return { model: { ...model, types: [...model.types, added] }, id };
}

/** Nodes whose lot changed, and whether each only grew to the north (same west, east and south border). */
function changes(before: Map<string, string>, after: Map<string, string>): { moved: string[]; north: string[] } {
  const moved: string[] = [];
  const north: string[] = [];
  for (const [id, lot] of before) {
    const now = after.get(id);
    if (now === undefined || now === lot) continue;
    moved.push(id);
    const [x0, z0, w0, d0] = lot.split(",").map(Number) as [number, number, number, number];
    const [x1, z1, w1, d1] = now.split(",").map(Number) as [number, number, number, number];
    if (x1 === x0 && w1 === w0 && z1 < z0 && z1 + d1 === z0 + d0) north.push(id);
  }
  return { moved: moved.sort(), north: north.sort() };
}

describe("a large class in a full district, where the strip in the south would push the districts below", () => {
  it.each([
    // Before: 11 lots moved. Now the region Media lies at the northern border of src, which grows
    // north as well.
    [1, "t:Sample.Media.Web|Sample.Media.Web.Handlers.ShipmentId", ["p:Sample.Media.Web", "~n:p:Sample.Media.Web|Sample.Media.Web", "~n:p:Sample.Media.Web|Sample.Media.Web.Handlers", "~r:src", "~r:src/Media"]],
  ])("grows north into free land: only the groups up the line change, and only to the north (600 types, seed %i, %s)", (seed, beside, grown) => {
    const model = generateModel({ types: 600, seed, members: true });
    const base = buildCity(model);
    const changed = withLargeClass(model, beside);
    const next = buildCity(changed.model, { plan: base.plan });
    const { moved, north } = changes(lots(base.city), lots(next.city));
    expect(next.report.relaid).toEqual([]);
    expect(moved).toEqual(grown);
    expect(north).toEqual(grown);
    // Every building keeps its lot; the new one stands in the north of its field.
    const after = lots(next.city);
    expect(after.get(changed.id)).toBeDefined();
    expect(checkCity(next.city)).toEqual([]);
    expect(siblingConflicts(next.city)).toBe(0);
    // Settled: the new plan gives the same city again.
    expect(bytes(buildCity(changed.model, { plan: next.plan }).city)).toBe(bytes(next.city));
  });

  it("a second large class in the same field grows it north once more, and the first keeps its lot", () => {
    // Since metric ccl-6 beside Sample.Customers.Contracts.RuleFactory: beside ShipmentRange in Reporting the second
    // class now takes a strip in the south of its field, which pushes a district with its nine buildings 28 m south.
    // Here both grow the district and its city north, and nothing else moves.
    const model = generateModel({ types: 600, seed: 1, members: true });
    const base = buildCity(model);
    const once = withLargeClass(model, "t:Sample.Customers.Contracts|Sample.Customers.Contracts.RuleFactory");
    const first = buildCity(once.model, { plan: base.plan });
    const twice = withLargeClass(once.model, "t:Sample.Customers.Contracts|Sample.Customers.Contracts.RuleFactory", "Second");
    const second = buildCity(twice.model, { plan: first.plan });
    const before = lots(first.city);
    const after = lots(second.city);
    expect(after.get(once.id)).toBe(before.get(once.id));
    const { moved } = changes(before, after);
    expect(moved.filter((id) => id.startsWith("t:"))).toEqual([]);
    expect(checkCity(second.city)).toEqual([]);
    expect(siblingConflicts(second.city)).toBe(0);
  });
});

describe("a region on an old plan with rings that grows: it no longer jumps away", () => {
  // M seed 1 with rings by name on the plan of a layout without rings, then a class as large
  // as the largest beside `Sample.Shipping.Web.Events.DiscountService`. The region `~r:src/Shipping` grew and, as the lighter
  // side, jumped 853 m east and south with all its lots: 94.25 % of the lots stayed. Now the field grows north, its
  // district pushes one district north, and the groups up the line grow north into free land.
  const CORE = new Set(["Models", "Events", "Commands", "Queries", "Validation"]);
  const MIDDLE = new Set(["Services", "Handlers", "Internal", "Mapping"]);
  function zoningByName(city: CityPackage): LayoutZoning {
    const count = new Map<number, number>();
    for (let i = 1; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.District) count.set(city.parent[i]!, (count.get(city.parent[i]!) ?? 0) + 1);
    const districts = new Map<string, ZoneRing>();
    for (let i = 1; i < city.nodeCount; i++) {
      if (city.kind[i] !== NodeKind.District || (count.get(city.parent[i]!) ?? 0) < 2) continue;
      const id = city.strings[city.idRef[i]!]!;
      const last = id.slice(id.lastIndexOf(".") + 1).replace(/\d+$/, "");
      districts.set(id, CORE.has(last) ? "core" : MIDDLE.has(last) ? "middle" : "edge");
    }
    return { districts };
  }

  it("keeps at least 99 % of the lots (before: 94.25 %)", () => {
    const model = generateModel({ ...PRESETS.M, seed: 1 });
    const base = buildCity(model);
    const zoning = zoningByName(base.city);
    const later = buildCity(model, { plan: base.plan, zoning });
    const changed = withLargeClass(model, "t:Sample.Shipping.Web|Sample.Shipping.Web.Events.DiscountService");
    const next = buildCity(changed.model, { plan: later.plan, zoning });
    const before = lots(later.city);
    const after = lots(next.city);
    let same = 0;
    for (const [id, lot] of before) if (after.get(id) === lot) same++;
    expect(same / before.size).toBeGreaterThanOrEqual(0.99);
    // The region keeps its place.
    expect(after.get("~r:src/Shipping")!.split(",").slice(0, 2)).toEqual(before.get("~r:src/Shipping")!.split(",").slice(0, 2));
    expect(checkCity(next.city)).toEqual([]);
    expect(siblingConflicts(next.city)).toBe(0);
  }, 60_000);
});
