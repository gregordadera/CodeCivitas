import { describe, expect, it } from "vitest";
import { buildCity, checkCity, LAYOUT_METRIC, PLAN_SCHEMA, type CityPlan } from "@codecivitas/core";
import { carryArrangement, outdatedPlan } from "../src/layout/plan-carry.js";
import { freeLots, moveLot, swapLots } from "../src/layout/plan.js";
import { makeModel, nodeIndex, tid, type TypeSpec } from "./model-builder.js";

/**
 * A plan of other rules (another `metric` or schema): the city is laid out anew, and the buildings of each district
 * stand as near to where the old plan had them as the new lots allow (`plan-carry.ts`).
 */

// One district of twelve buildings of one footprint, one of four of another, and a second project.
const types: TypeSpec[] = [
  ...Array.from({ length: 12 }, (_, i) => ({ project: "Shop", ns: "Shop.Orders", name: `Order${String(i).padStart(2, "0")}`, members: 5 })),
  ...Array.from({ length: 4 }, (_, i) => ({ project: "Shop", ns: "Shop.Orders", name: `Big${i}`, members: 60 })),
  ...Array.from({ length: 5 }, (_, i) => ({ project: "Billing", ns: "Billing", name: `Bill${i}`, members: 5 })),
];
const model = makeModel([{ name: "Shop" }, { name: "Billing" }], types, [["Shop|Shop.Orders.Order00", "Billing|Billing.Bill0"]]);
const id = (name: string) => tid(`Shop|Shop.Orders.${name}`);
const rect = (plan: CityPlan, of: string) => {
  const i = plan.ids.indexOf(of);
  return plan.rects.slice(i * 4, i * 4 + 4);
};

describe("a plan made under other rules", () => {
  const fresh = buildCity(model);

  it("is recognised by its metric or schema, and a plan of the rules of now is not", () => {
    expect(outdatedPlan(fresh.plan)).toBeNull();
    expect(outdatedPlan(null)).toBeNull();
    expect(outdatedPlan({ ...fresh.plan, metric: "ccl-5" })).not.toBeNull();
    expect(outdatedPlan({ ...fresh.plan, schema: "codecivitas.plan/0.2" as typeof PLAN_SCHEMA })).not.toBeNull();
    expect(outdatedPlan({ ...fresh.plan, schema: "something/0.1" as typeof PLAN_SCHEMA, metric: "ccl-5" })).toBeNull();
    expect(outdatedPlan({ ...fresh.plan, metric: "ccl-5", rects: fresh.plan.rects.slice(1) })).toBeNull();
  });

  it("changes nothing for a plan of the rules of now: no report of it, the same city", () => {
    const again = buildCity(model, { plan: fresh.plan });
    expect(again.report.outdated).toBeUndefined();
    expect(again.report.planUsed).toBe(true);
    expect(Array.from(again.city.lot)).toEqual(Array.from(fresh.city.lot));
  });

  it("lays the city out anew with the trades made by hand kept", () => {
    const traded = swapLots(fresh.plan, id("Order01"), id("Order10"));
    if (typeof traded === "string") throw new Error(traded);
    const old: CityPlan = { ...traded, metric: "ccl-0" };
    const built = buildCity(model, { plan: old });
    expect(built.plan.metric).toBe(LAYOUT_METRIC);
    expect(built.report.outdated).toEqual({ schema: PLAN_SCHEMA, metric: "ccl-0", buildings: 21, moved: 2 });
    // Each stands on the fresh lot of the other; every other building where a fresh layout puts it.
    expect(rect(built.plan, id("Order01"))).toEqual(rect(fresh.plan, id("Order10")));
    expect(rect(built.plan, id("Order10"))).toEqual(rect(fresh.plan, id("Order01")));
    for (const other of fresh.plan.ids) if (other !== id("Order01") && other !== id("Order10")) expect(rect(built.plan, other), other).toEqual(rect(fresh.plan, other));
    expect(checkCity(built.city)).toEqual([]);
    const at = nodeIndex(built.city);
    expect(built.city.lot[at.get(id("Order01"))! * 4]).toBe(fresh.city.lot[nodeIndex(fresh.city).get(id("Order10"))! * 4]);
    // The next layout follows the new plan as any plan of now.
    const next = buildCity(model, { plan: built.plan });
    expect(next.report.outdated).toBeUndefined();
    expect(Array.from(next.city.lot)).toEqual(Array.from(built.city.lot));
  });

  it("keeps a round of trades, measured relative to the building field, so a field of another size compares", () => {
    // Order02 → the lot of Order05, Order05 → the lot of Order08, Order08 → the lot of Order02.
    let traded = swapLots(fresh.plan, id("Order02"), id("Order05"));
    if (typeof traded === "string") throw new Error(traded);
    traded = swapLots(traded, id("Order02"), id("Order08"));
    if (typeof traded === "string") throw new Error(traded);
    // The old rules made every lot and field half as large again.
    const old: CityPlan = { ...traded, metric: "ccl-0", rects: traded.rects.map((v) => v * 1.5), fields: traded.fields.map((v, k) => (k % 5 === 0 ? v : v * 1.5)) };
    const built = buildCity(model, { plan: old });
    expect(built.report.outdated?.moved).toBe(3);
    expect(rect(built.plan, id("Order05"))).toEqual(rect(fresh.plan, id("Order02")));
    expect(rect(built.plan, id("Order08"))).toEqual(rect(fresh.plan, id("Order05")));
    expect(rect(built.plan, id("Order02"))).toEqual(rect(fresh.plan, id("Order08")));
    expect(checkCity(built.city)).toEqual([]);
  });

  it("puts a building moved by hand onto free land among its neighbours again: its spot was one of the old rules", () => {
    const i = fresh.plan.ids.indexOf(id("Order00"));
    const free = freeLots(fresh.plan, id("Order00"))!;
    const far = free.lots[free.lots.length - 1]!;
    const r = moveLot(fresh.plan, id("Order00"), far.x, far.z);
    if (typeof r === "string" || r.swapped !== null) throw new Error("no free lot");
    expect(r.plan.rects[i * 4]).not.toBe(fresh.plan.rects[i * 4]);
    const built = buildCity(model, { plan: { ...r.plan, metric: "ccl-0" } });
    expect(built.report.outdated).toEqual({ schema: PLAN_SCHEMA, metric: "ccl-0", buildings: 21, moved: 0 });
    expect(Array.from(built.city.lot)).toEqual(Array.from(fresh.city.lot));
  });

  it("keeps a plan of the rules of now as it is when carried onto itself", () => {
    const carried = carryArrangement(fresh.plan, { ...fresh.plan, metric: "ccl-0" });
    expect(carried.plan).toBe(fresh.plan);
    expect(carried.moved).toBe(0);
    expect(carried.buildings).toBe(21);
  });
});
