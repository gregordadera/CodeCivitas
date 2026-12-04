import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkCity,
  compareModels,
  comparisonIndex,
  followPlan,
  indexPlan,
  type CityPackage,
  type CityPlan,
  type Model,
  type PlanSuccession,
} from "@codecivitas/core";
import { makeModel, nodeIndex, tid, type TypeSpec } from "./model-builder.js";

const BILLING = ["Invoice", "InvoiceService", "Ledger", "Payment", "Receipt", "Refund", "Reminder", "TaxLine"];
const TAX = ["RateProvider", "Region", "TaxRule"];

function shop(): Model {
  const types: TypeSpec[] = [
    ...BILLING.map((name, k) => ({ project: "Shop", ns: "Shop.Billing", name, loc: 40 + k * 30, members: 4 + k })),
    ...TAX.map((name, k) => ({ project: "Shop", ns: "Shop.Tax", name, loc: 60 + k * 20 })),
  ];
  return makeModel([{ name: "Shop" }], types, [
    ["Shop|Shop.Billing.InvoiceService", "Shop|Shop.Billing.Invoice"],
    ["Shop|Shop.Billing.InvoiceService", "Shop|Shop.Tax.RateProvider"],
    ["Shop|Shop.Billing.Refund", "Shop|Shop.Billing.Payment"],
  ]);
}

/** The type `from` under a new name and maybe namespace; its file and everything else stay. */
function renamed(model: Model, from: string, name: string, ns?: string): Model {
  const m = structuredClone(model);
  const oldId = tid(from);
  const t = m.types.find((x) => x.id === oldId)!;
  t.name = name;
  t.ns = ns ?? t.ns;
  t.qualifiedName = `${t.ns}.${name}`;
  t.id = tid(`Shop|${t.qualifiedName}`);
  for (const e of m.edges) {
    if (e.from === oldId) e.from = t.id;
    if (e.to === oldId) e.to = t.id;
  }
  return m;
}

const lotOf = (city: CityPackage, id: string): number[] => {
  const k = nodeIndex(city).get(id);
  if (k === undefined) throw new Error(`${id} is not in the city`);
  return [...city.lot.subarray(k * 4, k * 4 + 4)];
};

const brownfieldsOf = (city: CityPackage): number[][] => {
  const out: number[][] = [];
  const b = city.brownfields ?? new Float32Array();
  for (let i = 0; i < b.length; i += 4) out.push([...b.subarray(i, i + 4)]);
  return out;
};

const by = (pairs: Record<string, string | undefined>): PlanSuccession => ({ afterOf: (id) => (id in pairs ? pairs[id] : id) });

describe("followPlan", () => {
  it("keeps the lot of a renamed type, which the layout alone gives up", () => {
    const before = buildCity(shop());
    const model = renamed(shop(), "Shop|Shop.Billing.InvoiceService", "VoucherService");
    const c = compareModels(shop(), model);
    expect(c.types.matched.map((p) => [p.before, p.after])).toEqual([[tid("Shop|Shop.Billing.InvoiceService"), tid("Shop|Shop.Billing.VoucherService")]]);
    const plan = followPlan(before.plan, comparisonIndex(c));
    expect(plan).not.toBe(before.plan);
    expect(before.plan.ids).toContain(tid("Shop|Shop.Billing.InvoiceService"));
    expect(plan.ids).toContain(tid("Shop|Shop.Billing.VoucherService"));
    expect(plan.ids).not.toContain(tid("Shop|Shop.Billing.InvoiceService"));

    const followed = buildCity(model, { plan });
    expect(lotOf(followed.city, tid("Shop|Shop.Billing.VoucherService"))).toEqual(lotOf(before.city, tid("Shop|Shop.Billing.InvoiceService")));
    expect(followed.report).toMatchObject({ planUsed: true, placed: 0, moved: 0 });
    expect(brownfieldsOf(followed.city)).toEqual([]);
    expect(checkCity(followed.city).filter((i) => i.level === "error")).toEqual([]);
    // Without following, the renamed type is a removed and a new one that the layout places anew, elsewhere.
    const plain = buildCity(model, { plan: before.plan });
    expect(plain.report.placed).toBe(1);
    expect(lotOf(plain.city, tid("Shop|Shop.Billing.VoucherService"))).not.toEqual(lotOf(before.city, tid("Shop|Shop.Billing.InvoiceService")));
    // The plan passed in stays as it is.
    expect(before.plan.ids).toContain(tid("Shop|Shop.Billing.InvoiceService"));
  });

  it("gives a type that moved to another district a lot there and leaves a brownfield", () => {
    const before = buildCity(shop());
    const model = renamed(shop(), "Shop|Shop.Billing.TaxLine", "TaxLine", "Shop.Tax");
    const c = compareModels(shop(), model);
    expect(c.types.matched[0]).toMatchObject({ moved: "namespace", after: tid("Shop|Shop.Tax.TaxLine") });
    const after = buildCity(model, { plan: followPlan(before.plan, comparisonIndex(c)) });
    const old = lotOf(before.city, tid("Shop|Shop.Billing.TaxLine"));
    const now = lotOf(after.city, tid("Shop|Shop.Tax.TaxLine"));
    expect(now).not.toEqual(old);
    // Its lot lies in the district Shop.Tax, the old one is a brownfield of Shop.Billing.
    const nodes = nodeIndex(after.city);
    const k = nodes.get(tid("Shop|Shop.Tax.TaxLine"))!;
    expect(after.city.strings[after.city.idRef[after.city.parent[k]!]!]).toBe("~n:p:Shop|Shop.Tax");
    expect(brownfieldsOf(after.city).map((b) => b.slice(0, 2))).toEqual([old.slice(0, 2)]);
    // Everything else stayed.
    for (const name of BILLING.filter((n) => n !== "TaxLine")) expect(lotOf(after.city, tid(`Shop|Shop.Billing.${name}`))).toEqual(lotOf(before.city, tid(`Shop|Shop.Billing.${name}`)));
  });

  it("gives the old lot to the renamed type when a new type takes over its old ID, not to the newcomer", () => {
    const before = buildCity(shop());
    // Ledger became Journal; a new type is called Ledger now.
    const model = renamed(shop(), "Shop|Shop.Billing.Ledger", "Journal");
    model.types.push({ ...structuredClone(model.types.find((t) => t.name === "Receipt")!), id: tid("Shop|Shop.Billing.Ledger"), name: "Ledger", qualifiedName: "Shop.Billing.Ledger", files: [{ path: "Shop/Ledger2.cs", start: 1, end: 20 }] });
    const plan = followPlan(before.plan, by({ [tid("Shop|Shop.Billing.Ledger")]: tid("Shop|Shop.Billing.Journal") }));
    const after = buildCity(model, { plan });
    expect(lotOf(after.city, tid("Shop|Shop.Billing.Journal"))).toEqual(lotOf(before.city, tid("Shop|Shop.Billing.Ledger")));
    expect(lotOf(after.city, tid("Shop|Shop.Billing.Ledger"))).not.toEqual(lotOf(before.city, tid("Shop|Shop.Billing.Ledger")));
    expect(after.report.placed).toBe(1);
  });

  it("lets an entry that is already under the new ID give way, its lot a brownfield, and keeps the plan consistent", () => {
    const before = buildCity(shop()).plan;
    const refund = tid("Shop|Shop.Billing.Refund");
    const receipt = tid("Shop|Shop.Billing.Receipt");
    // A stale entry: Receipt stays in the plan under its ID, and Refund follows to that ID.
    const plan = followPlan(before, by({ [refund]: receipt }));
    expect(new Set(plan.ids).size).toBe(plan.ids.length);
    expect(plan.ids).toHaveLength(before.ids.length - 1);
    const i = plan.ids.indexOf(receipt);
    const r = before.ids.indexOf(refund);
    const gone = before.ids.indexOf(receipt);
    expect(plan.rects.slice(i * 4, i * 4 + 4)).toEqual(before.rects.slice(r * 4, r * 4 + 4));
    // Its district lists the lot of the stale entry as a brownfield, in the new indices.
    const district = plan.ids.indexOf("~n:p:Shop|Shop.Billing");
    expect(plan.parents[i]).toBe(district);
    expect(plan.vacant).toEqual([district, before.rects[gone * 4]!, before.rects[gone * 4 + 1]!, before.rects[gone * 4 + 2]!]);
    const index = indexPlan(plan)!;
    expect(index).not.toBeNull();
    for (let k = 0; k < plan.parents.length; k++) if (plan.parents[k]! >= 0) expect(plan.ids[plan.parents[k]!]!.startsWith("~") || plan.ids[plan.parents[k]!]!.startsWith("p:")).toBe(true);
    for (let f = 0; f < plan.fields.length; f += 5) expect(plan.ids[plan.fields[f]!]!.startsWith("~n:")).toBe(true);
    // The city from it is valid.
    const model = shop();
    model.types = model.types.filter((t) => t.id !== refund);
    expect(checkCity(buildCity(model, { plan }).city).filter((x) => x.level === "error")).toEqual([]);
  });

  it("returns the same plan when no ID changes, and leaves groups and gone types alone", () => {
    const before = buildCity(shop()).plan;
    expect(followPlan(before, by({}))).toBe(before);
    expect(followPlan(before, by({ [tid("Shop|Shop.Billing.Refund")]: undefined, "~n:p:Shop|Shop.Tax": "~n:p:Shop|Shop.Other" }))).toBe(before);
    // Two types that trade names trade IDs in the plan, and so keep their lots.
    const a = tid("Shop|Shop.Billing.Payment");
    const b = tid("Shop|Shop.Billing.Refund");
    const swapped: CityPlan = followPlan(before, by({ [a]: b, [b]: a }));
    expect(swapped.ids.indexOf(b)).toBe(before.ids.indexOf(a));
    expect(swapped.ids.indexOf(a)).toBe(before.ids.indexOf(b));
    expect(swapped.rects).toBe(before.rects);
  });
});
