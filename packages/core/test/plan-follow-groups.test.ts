import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkCity,
  compareModels,
  comparisonIndex,
  followPlan,
  freeLots,
  moveLot,
  projectId,
  typeId,
  type CityPackage,
  type Model,
} from "@codecivitas/core";
import { makeModel, nodeIndex, type TypeSpec } from "./model-builder.js";

const BILLING = ["Invoice", "InvoiceService", "Ledger", "Payment", "Receipt", "Refund", "Reminder", "TaxLine"];
const INTERNAL = ["Batch", "Cursor", "Queue"];
const TAX = ["RateProvider", "Region", "TaxRule"];

function shop(project = "Shop"): Model {
  const types: TypeSpec[] = [
    ...BILLING.map((name, k) => ({ project, ns: "Shop.Billing", name, loc: 40 + k * 30, members: 3 + (k % 4) * 6 })),
    ...INTERNAL.map((name, k) => ({ project, ns: "Shop.Billing.Internal", name, loc: 50 + k * 25 })),
    ...TAX.map((name, k) => ({ project, ns: "Shop.Tax", name, loc: 60 + k * 20 })),
  ];
  return makeModel([{ name: project }], types, [
    [`${project}|Shop.Billing.InvoiceService`, `${project}|Shop.Billing.Invoice`],
    [`${project}|Shop.Billing.InvoiceService`, `${project}|Shop.Tax.RateProvider`],
    [`${project}|Shop.Billing.Refund`, `${project}|Shop.Billing.Payment`],
    [`${project}|Shop.Billing.Internal.Queue`, `${project}|Shop.Billing.Ledger`],
  ]);
}

/** Every type of namespace `from` (and the namespaces within) moves below `to`; files, members and sizes stay. */
function renameNamespace(model: Model, from: string, to: string, only?: (name: string) => boolean): Model {
  const m = structuredClone(model);
  const ids = new Map<string, string>();
  for (const t of m.types) {
    if (!(t.ns === from || t.ns.startsWith(`${from}.`)) || (only && !only(t.name))) continue;
    t.ns = to + t.ns.slice(from.length);
    t.qualifiedName = `${t.ns}.${t.name}`;
    const project = t.project.slice(2);
    const id = typeId(project, t.qualifiedName);
    ids.set(t.id, id);
    t.id = id;
  }
  for (const e of m.edges) {
    e.from = ids.get(e.from) ?? e.from;
    e.to = ids.get(e.to) ?? e.to;
  }
  return m;
}

/** The project gets another name and ID; its file stays where it was. */
function renameProject(model: Model, from: string, to: string): Model {
  const m = structuredClone(model);
  const ids = new Map<string, string>();
  for (const p of m.projects) {
    if (p.id !== projectId(from)) continue;
    p.id = projectId(to);
    p.name = to;
  }
  for (const t of m.types) {
    if (t.project !== projectId(from)) continue;
    t.project = projectId(to);
    const id = typeId(to, t.qualifiedName);
    ids.set(t.id, id);
    t.id = id;
  }
  for (const e of m.edges) {
    e.from = ids.get(e.from) ?? e.from;
    e.to = ids.get(e.to) ?? e.to;
  }
  return m;
}

const lot = (city: CityPackage, id: string): number[] => {
  const k = nodeIndex(city).get(id);
  if (k === undefined) throw new Error(`${id} is not in the city`);
  return [...city.lot.subarray(k * 4, k * 4 + 4)];
};

const errors = (city: CityPackage) => checkCity(city).filter((i) => i.level === "error");

/** The city of `after`, laid out with the plan of `before` followed through the comparison. */
function followed(before: Model, after: Model) {
  const old = buildCity(before);
  const c = compareModels(before, after);
  const plan = followPlan(old.plan, comparisonIndex(c));
  return { old, c, plan, now: buildCity(after, { plan }) };
}

const D = (project: string, ns: string) => `~n:${projectId(project)}|${ns}`;
const T = (project: string, qualified: string) => typeId(project, qualified);

describe("districts follow their types", () => {
  it("keeps a renamed namespace with its buildings where it was, the namespace within it too", () => {
    const after = renameNamespace(shop(), "Shop.Billing", "Shop.Invoicing");
    const { old, c, plan, now } = followed(shop(), after);
    expect(c.districts).toEqual([
      { before: D("Shop", "Shop.Billing"), after: D("Shop", "Shop.Invoicing"), types: 11, counted: 11, sure: expect.any(Boolean) },
      { before: D("Shop", "Shop.Billing.Internal"), after: D("Shop", "Shop.Invoicing.Internal"), types: 3, counted: 3, sure: expect.any(Boolean) },
    ]);
    expect(plan.ids).toContain(D("Shop", "Shop.Invoicing"));
    expect(plan.ids).not.toContain(D("Shop", "Shop.Billing"));
    // The rectangles: the district, the one within it and every building stand where they stood.
    expect(lot(now.city, D("Shop", "Shop.Invoicing"))).toEqual(lot(old.city, D("Shop", "Shop.Billing")));
    expect(lot(now.city, D("Shop", "Shop.Invoicing.Internal"))).toEqual(lot(old.city, D("Shop", "Shop.Billing.Internal")));
    for (const name of BILLING) expect(lot(now.city, T("Shop", `Shop.Invoicing.${name}`))).toEqual(lot(old.city, T("Shop", `Shop.Billing.${name}`)));
    for (const name of INTERNAL) expect(lot(now.city, T("Shop", `Shop.Invoicing.Internal.${name}`))).toEqual(lot(old.city, T("Shop", `Shop.Billing.Internal.${name}`)));
    for (const name of TAX) expect(lot(now.city, T("Shop", `Shop.Tax.${name}`))).toEqual(lot(old.city, T("Shop", `Shop.Tax.${name}`)));
    expect(now.report).toMatchObject({ planUsed: true, placed: 0, moved: 0 });
    expect(errors(now.city)).toEqual([]);
    // In the plan of the new city too: the district keeps its rectangle relative to the city.
    const i = old.plan.ids.indexOf(D("Shop", "Shop.Billing"));
    const j = now.plan.ids.indexOf(D("Shop", "Shop.Invoicing"));
    expect(now.plan.rects.slice(j * 4, j * 4 + 4)).toEqual(old.plan.rects.slice(i * 4, i * 4 + 4));
    // Without the districts following, the buildings were found again but their district was laid out anew.
    const plain = buildCity(after, { plan: followPlan(old.plan, { afterOf: comparisonIndex(c).afterOf }) });
    expect(plain.report.placed).toBeGreaterThan(0);
  });

  it("keeps the city, its districts and buildings of a renamed project where they were", () => {
    const after = renameProject(shop(), "Shop", "Store");
    const { old, c, plan, now } = followed(shop(), after);
    expect(c.projects.matched.map((p) => [p.before, p.after])).toEqual([[projectId("Shop"), projectId("Store")]]);
    expect(c.districts!.map((d) => [d.before, d.after])).toEqual([
      [D("Shop", "Shop"), D("Store", "Shop")],
      [D("Shop", "Shop.Billing"), D("Store", "Shop.Billing")],
      [D("Shop", "Shop.Billing.Internal"), D("Store", "Shop.Billing.Internal")],
      [D("Shop", "Shop.Tax"), D("Store", "Shop.Tax")],
    ]);
    expect(plan.ids).toContain(projectId("Store"));
    expect(lot(now.city, projectId("Store"))).toEqual(lot(old.city, projectId("Shop")));
    expect(lot(now.city, D("Store", "Shop.Billing"))).toEqual(lot(old.city, D("Shop", "Shop.Billing")));
    expect(lot(now.city, D("Store", "Shop.Tax"))).toEqual(lot(old.city, D("Shop", "Shop.Tax")));
    for (const name of BILLING) expect(lot(now.city, T("Store", `Shop.Billing.${name}`))).toEqual(lot(old.city, T("Shop", `Shop.Billing.${name}`)));
    expect(now.report).toMatchObject({ placed: 0, moved: 0 });
    expect(errors(now.city)).toEqual([]);
  });

  it("does not give the old lot to a new namespace under the old name", () => {
    const renamed = renameNamespace(shop(), "Shop.Billing", "Shop.Invoicing");
    const extra = ["Coupon", "Voucher", "Wallet"];
    renamed.types.push(...makeModel([{ name: "Shop" }], extra.map((name) => ({ project: "Shop", ns: "Shop.Billing", name, loc: 30 }))).types);
    const { old, c, plan, now } = followed(shop(), renamed);
    expect(c.districts!.find((d) => d.before === D("Shop", "Shop.Billing"))?.after).toBe(D("Shop", "Shop.Invoicing"));
    expect(c.districts!.some((d) => d.after === D("Shop", "Shop.Billing"))).toBe(false);
    expect(new Set(plan.ids).size).toBe(plan.ids.length);
    expect(plan.ids).not.toContain(D("Shop", "Shop.Billing"));
    expect(lot(now.city, D("Shop", "Shop.Invoicing"))).toEqual(lot(old.city, D("Shop", "Shop.Billing")));
    // The newcomer is laid out on new land: it overlaps nothing of the old district.
    const a = lot(now.city, D("Shop", "Shop.Billing"));
    const b = lot(now.city, D("Shop", "Shop.Invoicing"));
    expect(a[0]! + a[2]! <= b[0]! || b[0]! + b[2]! <= a[0]! || a[1]! + a[3]! <= b[1]! || b[1]! + b[3]! <= a[1]!).toBe(true);
    expect(errors(now.city)).toEqual([]);
  });

  it("does not let a district whose types split in two follow either", () => {
    const half = new Set(BILLING.slice(0, 4));
    const split = renameNamespace(renameNamespace(shop(), "Shop.Billing", "Shop.Left", (n) => half.has(n) || INTERNAL.includes(n)), "Shop.Billing", "Shop.Right");
    // 4 + 3 (the namespace within) went left, 4 right: the left side has 7 of 11, a majority.
    const c = compareModels(shop(), split);
    expect(c.districts!.filter((d) => d.before === D("Shop", "Shop.Billing")).map((d) => d.after)).toEqual([D("Shop", "Shop.Left")]);
    // Without the namespace within, 4 and 4: no majority, nobody follows.
    const flat = renameNamespace(renameNamespace(shop(), "Shop.Billing.Internal", "Shop.Tax.Internal"), "Shop.Billing", "Shop.Left", (n) => half.has(n));
    const even = renameNamespace(flat, "Shop.Billing", "Shop.Right");
    const e = compareModels(shop(), even);
    expect(e.districts!.filter((d) => d.before === D("Shop", "Shop.Billing"))).toEqual([]);
    const plan = followPlan(buildCity(shop()).plan, comparisonIndex(e));
    expect(new Set(plan.ids).size).toBe(plan.ids.length);
    expect(errors(buildCity(even, { plan }).city)).toEqual([]);
  });

  it("gives the new district of two that merged to the larger one, and takes the smaller one's entry out", () => {
    const merged = renameNamespace(renameNamespace(shop(), "Shop.Billing", "Shop.Money"), "Shop.Tax", "Shop.Money");
    const { old, c, plan, now } = followed(shop(), merged);
    const to = c.districts!.filter((d) => d.after === D("Shop", "Shop.Money"));
    expect(to.map((d) => d.before)).toEqual([D("Shop", "Shop.Billing")]);
    expect(new Set(plan.ids).size).toBe(plan.ids.length);
    expect(lot(now.city, D("Shop", "Shop.Money"))).toEqual(lot(old.city, D("Shop", "Shop.Billing")));
    expect(errors(now.city)).toEqual([]);
  });

  it("lets a renamed namespace take the key of one that took its old one (two names traded)", () => {
    const a = renameNamespace(shop(), "Shop.Tax", "Shop.Tmp");
    const b = renameNamespace(a, "Shop.Billing", "Shop.Tax");
    const traded = renameNamespace(b, "Shop.Tmp", "Shop.Billing");
    const { old, c, plan, now } = followed(shop(), traded);
    expect(c.districts!.find((d) => d.before === D("Shop", "Shop.Tax"))?.after).toBe(D("Shop", "Shop.Billing"));
    expect(c.districts!.find((d) => d.before === D("Shop", "Shop.Billing"))?.after).toBe(D("Shop", "Shop.Tax"));
    expect(new Set(plan.ids).size).toBe(plan.ids.length);
    expect(lot(now.city, D("Shop", "Shop.Tax"))).toEqual(lot(old.city, D("Shop", "Shop.Billing")));
    expect(lot(now.city, D("Shop", "Shop.Billing"))).toEqual(lot(old.city, D("Shop", "Shop.Tax")));
    expect(errors(now.city)).toEqual([]);
  });

  it("gives the same city for a model without renames", () => {
    const old = buildCity(shop());
    const c = compareModels(shop(), shop());
    expect(c.districts).toEqual([]);
    const plan = followPlan(old.plan, comparisonIndex(c));
    expect(plan).toBe(old.plan);
    const again = buildCity(shop(), { plan });
    expect([...again.city.lot]).toEqual([...old.city.lot]);
    expect(again.plan).toEqual(old.plan);
  });

  it("follows sure districts only when asked for sure ones", () => {
    const c = compareModels(shop(), renameNamespace(shop(), "Shop.Billing", "Shop.Invoicing"));
    const index = comparisonIndex(c);
    const pair = c.districts!.find((d) => d.before === D("Shop", "Shop.Billing"))!;
    expect(index.groupAfterOf(pair.before)).toBe(pair.after);
    expect(index.groupAfterOf(pair.before, true)).toBe(pair.sure ? pair.after : pair.before);
    expect(index.groupAfterOf("~r:Elsewhere")).toBe("~r:Elsewhere");
  });
});

describe("moveLot and freeLots", () => {
  it("reads world lots from the plan exactly as the city package has them", () => {
    const { city, plan } = buildCity(shop());
    const nodes = nodeIndex(city);
    for (const [id, k] of nodes) {
      if (city.kind[k] !== 4) continue;
      const info = freeLots(plan, id)!;
      expect(info, id).not.toBeNull();
      expect([info.lot.x, info.lot.z, info.lot.w, info.lot.d]).toEqual([...city.lot.subarray(k * 4, k * 4 + 4)]);
      // Free lots lie in the field, keep the street to every building and to each other.
      for (const l of info.lots) {
        expect(l.x >= info.field.x && l.z >= info.field.z && l.x + l.w <= info.field.x + info.field.w && l.z + l.d <= info.field.z + info.field.d).toBe(true);
      }
    }
  });

  it("moves a building to a free lot; the next layout keeps it there and moves nothing else", () => {
    const { city, plan } = buildCity(shop());
    const id = T("Shop", "Shop.Billing.Ledger");
    const info = freeLots(plan, id)!;
    expect(info.lots.length).toBeGreaterThan(0);
    const target = info.lots[0]!;
    const moved = moveLot(plan, id, target.x, target.z);
    if (typeof moved === "string") throw new Error(moved);
    expect(moved.swapped).toBeNull();
    expect(moved.from).toEqual({ x: info.lot.x, z: info.lot.z });
    expect(moved.to).toEqual({ x: target.x, z: target.z });
    const now = buildCity(shop(), { plan: moved.plan });
    expect(lot(now.city, id)).toEqual([target.x, target.z, info.lot.w, info.lot.d]);
    const nodes = nodeIndex(city);
    for (const [other, k] of nodes) if (other !== id) expect(lot(now.city, other), other).toEqual([...city.lot.subarray(k * 4, k * 4 + 4)]);
    expect(errors(now.city)).toEqual([]);
    // And back: undo is the move to the corner it left.
    const back = moveLot(moved.plan, id, moved.from.x, moved.from.z);
    if (typeof back === "string") throw new Error(back);
    expect(buildCity(shop(), { plan: back.plan }).city.lot).toEqual(city.lot);
  });

  it("swaps onto a building of the same footprint, refuses other footprints, streets, other districts and outside", () => {
    const { city, plan } = buildCity(shop());
    const nodes = nodeIndex(city);
    const fp = (id: string) => city.lot[nodes.get(id)! * 4 + 2]!;
    const billing = BILLING.map((n) => T("Shop", `Shop.Billing.${n}`));
    const a = billing.find((x) => billing.some((y) => y !== x && fp(y) === fp(x)))!;
    expect(a).toBeDefined();
    const same = billing.find((b) => b !== a && fp(b) === fp(a))!;
    const other = billing.find((b) => fp(b) !== fp(a))!;
    expect(other).toBeDefined();
    const la = lot(city, a);
    const ls = lot(city, same);
    const r = moveLot(plan, a, ls[0]!, ls[1]!);
    if (typeof r === "string") throw new Error(r);
    expect(r.swapped).toBe(same);
    const now = buildCity(shop(), { plan: r.plan });
    expect(lot(now.city, a).slice(0, 2)).toEqual(ls.slice(0, 2));
    expect(lot(now.city, same).slice(0, 2)).toEqual(la.slice(0, 2));
    const lo = lot(city, other);
    expect(moveLot(plan, a, lo[0]! + lo[2]! / 2 - la[2]! / 2, lo[1]! + lo[3]! / 2 - la[3]! / 2)).toBe("occupied");
    // One metre beside its neighbour: closer than the street.
    expect(moveLot(plan, a, lo[0]! + lo[2]! + 1, lo[1]!)).toMatch(/occupied|outside/);
    expect(moveLot(plan, a, la[0]!, la[1]!)).toBe("same");
    const tax = lot(city, T("Shop", "Shop.Tax.Region"));
    expect(moveLot(plan, a, tax[0]!, tax[1]!)).toBe("other-district");
    expect(moveLot(plan, a, -5000, -5000)).toBe("outside");
    expect(moveLot(plan, "t:Nope|X", 0, 0)).toBe("unknown");
    expect(moveLot(plan, D("Shop", "Shop.Billing"), 0, 0)).toBe("not-buildings");
  });

  it("takes a brownfield the building moves onto off the list", () => {
    const old = buildCity(shop());
    const fewer = shop();
    fewer.types = fewer.types.filter((t) => t.name !== "Receipt");
    const { plan } = buildCity(fewer, { plan: old.plan });
    expect(plan.vacant?.length).toBe(4);
    const side = plan.vacant![3]!;
    // A building that fits on the brownfield.
    const nodes = nodeIndex(old.city);
    const id = BILLING.filter((n) => n !== "Receipt").map((n) => T("Shop", `Shop.Billing.${n}`)).find((x) => old.city.lot[nodes.get(x)! * 4 + 2]! <= side)!;
    expect(id).toBeDefined();
    const info = freeLots(plan, id)!;
    const brown = info.lots.find((l) => l.brownfield)!;
    expect(brown).toBeDefined();
    expect(info.lots[0]).toBe(brown);
    const r = moveLot(plan, id, brown.x, brown.z);
    if (typeof r === "string") throw new Error(r);
    expect(r.plan.vacant ?? []).toEqual([]);
  });
});
