import { describe, expect, it } from "vitest";
import {
  buildCity,
  builtOnBrownfields,
  checkPrint,
  chronicleBuiltLine,
  chronicleLines,
  chronicleOf,
  chronicleSummary,
  printOf,
  PRINT_LOTS_PER_DISTRICT,
  withPrintLots,
  type CityPlan,
  type ModelPrint,
} from "@codecivitas/core";
import { lotsById, makeModel, tid, type TypeSpec } from "./model-builder.js";

// The city chronicle says which new buildings stand on a brownfield of the last visit: read from the
// city plans of both visits, never guessed; a district laid out anew, and a print without the plan, say nothing.

const catalog: TypeSpec[] = Array.from({ length: 14 }, (_, k) => ({ project: "App", ns: "App.Catalog", name: `Type${String.fromCharCode(65 + k)}`, members: 5 }));
const orders: TypeSpec[] = ["Order", "OrderLine", "Payment"].map((name) => ({ project: "App", ns: "App.Orders", name, members: 5 }));
const all = [...catalog, ...orders];
const model = (list: TypeSpec[]) => makeModel([{ name: "App" }], list);
const build = (list: TypeSpec[], plan?: CityPlan | null) => buildCity(model(list), { plan: plan ?? null });
const without = (list: TypeSpec[], ...names: string[]) => list.filter((t) => !names.includes(t.name));
const type = (name: string, ns = "App.Catalog"): TypeSpec => ({ project: "App", ns, name, members: 5 });
const since = "2026-12-01T08:00:00.000Z";
const CATALOG = "~n:p:App|App.Catalog";

/** The last visit: the city without TypeC (its lot a brownfield), laid out from the city with it. */
function lastVisit(...gone: string[]) {
  const base = build(all);
  const list = without(all, ...(gone.length > 0 ? gone : ["TypeC"]));
  const city = build(list, base.plan);
  return { base, list, city, print: printOf(model(list), { plan: city.plan }) };
}

/** The chronicle from the last visit to `list` laid out with `plan`. */
function chronicleTo(before: ModelPrint, list: TypeSpec[], plan: CityPlan) {
  return chronicleOf(before, printOf(model(list), { plan }), { since, plan });
}

/** The plan with the lots of the buildings of the district (and its brownfields) moved by `dz` to the south. */
function shifted(plan: CityPlan, district: string, dz: number, only?: (id: string) => boolean): CityPlan {
  const node = plan.ids.indexOf(district);
  const rects = plan.rects.slice();
  for (let i = 0; i < plan.ids.length; i++) if (plan.parents[i] === node && (!only || only(plan.ids[i]!))) rects[i * 4 + 1]! += dz;
  const out: CityPlan = { ...plan, rects };
  if (plan.vacant && !only) {
    out.vacant = plan.vacant.slice();
    for (let v = 0; v < out.vacant.length; v += 4) if (out.vacant[v] === node) out.vacant[v + 2]! += dz;
  }
  return out;
}

describe("the lots in the print", () => {
  it("keeps the districts with brownfields, their brownfields and the lots of their buildings by row", () => {
    const { city, print } = lastVisit();
    expect(city.plan.vacant).toHaveLength(4);
    const lots = print.lots!;
    expect(lots.metric).toBe(city.plan.metric);
    expect(lots.districts.map((d) => d[0])).toEqual([CATALOG]);
    const [, vacant, buildings] = lots.districts[0]!;
    expect(vacant).toEqual(city.plan.vacant!.slice(1));
    // The 13 buildings of the catalog, none of the orders (no brownfield there).
    expect(buildings).toHaveLength(13 * 4);
    const rows = new Set<number>();
    for (let k = 0; k < buildings.length; k += 4) rows.add(buildings[k]!);
    expect([...rows].map((r) => print.types[r]![1]).sort()).toEqual(without(catalog, "TypeC").map((t) => t.name));
  });

  it("is empty for a plan without brownfields, absent without a plan, and survives the check of a print from outside", () => {
    const base = build(all);
    expect(printOf(model(all), { plan: base.plan }).lots).toEqual({ metric: base.plan.metric, districts: [] });
    expect(printOf(model(all)).lots).toBeUndefined();
    const { print } = lastVisit();
    expect(checkPrint(JSON.parse(JSON.stringify(print)))).not.toBeNull();
    const bad = (change: (p: ModelPrint) => void) => {
      const p = JSON.parse(JSON.stringify(print)) as ModelPrint;
      change(p);
      return checkPrint(p);
    };
    expect(bad((p) => (p.lots!.districts[0]![2][0] = p.types.length))).toBeNull();
    expect(bad((p) => (p.lots!.districts[0]![1] = [1, 2]))).toBeNull();
    expect(bad((p) => (p.lots!.districts[0]![0] = "p:App"))).toBeNull();
    expect(bad((p) => ((p.lots as unknown as { metric: number }).metric = 6))).toBeNull();
    expect(bad((p) => (p.lots!.districts[0]![2][1] = Number.NaN))).toBeNull();
    expect(bad((p) => delete p.lots)).not.toBeNull();
  });

  it("keeps at most 24 lots per district, those nearest to its brownfields; a building that stayed is never new", () => {
    const big = Array.from({ length: 40 }, (_, k) => type(`Item${String(k).padStart(2, "0")}`));
    const base = build(big);
    const last = without(big, "Item01");
    const seen = build(last, base.plan);
    const print = printOf(model(last), { plan: seen.plan });
    const [, vacant, kept] = print.lots!.districts[0]!;
    expect(kept).toHaveLength(PRINT_LOTS_PER_DISTRICT * 4);
    // The nearest ones: none kept lies further from the brownfield than one left out.
    const centre = (x: number, z: number, s: number) => [x + s / 2, z + s / 2] as const;
    const [bx, bz] = centre(vacant[0]!, vacant[1]!, vacant[2]!);
    const far = (x: number, z: number, s: number) => Math.hypot(centre(x, z, s)[0] - bx, centre(x, z, s)[1] - bz);
    const keptRows = new Set<number>();
    let furthest = 0;
    for (let k = 0; k < kept.length; k += 4) {
      keptRows.add(kept[k]!);
      furthest = Math.max(furthest, far(kept[k + 1]!, kept[k + 2]!, kept[k + 3]!));
    }
    const node = seen.plan.ids.indexOf("~n:p:App|App.Catalog");
    const left = seen.plan.ids.flatMap((id, i) => (seen.plan.parents[i] === node && !keptRows.has(print.types.findIndex((t) => t[1] === id.split(".").at(-1))) ? [i] : []));
    expect(left).toHaveLength(39 - PRINT_LOTS_PER_DISTRICT);
    for (const i of left) expect(far(seen.plan.rects[i * 4]!, seen.plan.rects[i * 4 + 1]!, seen.plan.rects[i * 4 + 2]!)).toBeGreaterThanOrEqual(furthest);

    // Now: a new Item01b; then the furthest building trades lots with it, so a building that stayed (and is not among
    // the lots kept) stands on the brownfield: it is not new, and the new one stands elsewhere.
    const now = [...last, type("Item01b")];
    const next = build(now, seen.plan);
    expect(chronicleTo(print, now, next.plan).built?.types.map((t) => t.qualifiedName)).toEqual(["App.Catalog.Item01b"]);
    const swapped = { ...next.plan, rects: next.plan.rects.slice() };
    const a = next.plan.ids.indexOf(tid("App|App.Catalog.Item01b"));
    const b = next.plan.ids.indexOf(tid(`App|App.Catalog.${seen.plan.ids[left.at(-1)!]!.split(".").at(-1)}`));
    for (let k = 0; k < 4; k++) [swapped.rects[a * 4 + k], swapped.rects[b * 4 + k]] = [next.plan.rects[b * 4 + k]!, next.plan.rects[a * 4 + k]!];
    expect(chronicleTo(print, now, swapped).built).toBeUndefined();
  });

  it("is added to a print made before, by the IDs the print derives", () => {
    const { list, city, print } = lastVisit();
    const plain = printOf(model(list));
    expect(withPrintLots(plain, city.plan)).toEqual(print);
    expect(withPrintLots(print, null).lots).toBeUndefined();
  });
});

describe("brownfields built on", () => {
  it("names a new building on a brownfield of the last visit, in the details and not in the sentence", () => {
    const { list, city, print } = lastVisit();
    const now = [...list, type("TypeBz")];
    const next = build(now, city.plan);
    // The layout put it on the lot TypeC left.
    expect(lotsById(next.city).get(tid("App|App.Catalog.TypeBz"))).toBe(lotsById(lastVisit().base.city).get(tid("App|App.Catalog.TypeC")));
    const r = chronicleTo(print, now, next.plan);
    expect(r.built).toEqual({
      count: 1,
      moved: 0,
      types: [{ id: tid("App|App.Catalog.TypeBz"), qualifiedName: "App.Catalog.TypeBz", districtId: CATALOG, district: "App.Catalog in App" }],
    });
    expect(chronicleLines(r)).toContain("Brownfields built on (1 new building): App.Catalog.TypeBz = t:App|App.Catalog.TypeBz (App.Catalog in App).");
    expect(chronicleSummary(r)).not.toMatch(/brownfield/i);
  });

  it("does not count a lot left free since the last visit, nor a building that stayed", () => {
    const { list, city, print } = lastVisit();
    // TypeD went after the last visit; TypeBz takes the brownfield of TypeC, TypeBzz the lot of TypeD.
    const now = [...without(list, "TypeD"), type("TypeBz"), type("TypeBzz")];
    const next = build(now, city.plan);
    const lots = lotsById(next.city);
    const before = lotsById(lastVisit().base.city);
    expect(lots.get(tid("App|App.Catalog.TypeBzz"))).toBe(before.get(tid("App|App.Catalog.TypeD")));
    const r = chronicleTo(print, now, next.plan);
    expect(r.built?.types.map((t) => t.qualifiedName)).toEqual(["App.Catalog.TypeBz"]);
    // The lot of TypeD is a brownfield of this visit, not one built on.
    expect(r.brownfields?.left).toBe(1);
  });

  it("says nothing for a district laid out anew, where the lots of the buildings that stayed moved", () => {
    const { list, city, print } = lastVisit();
    const now = [...without(list, "TypeA"), type("TypeBz"), type("TypeBzz"), type("TypeBzzz")];
    // Surveyed anew: the buildings are packed again, one slot further on; TypeBzz stands on the old brownfield.
    const fresh = build(now);
    const before = lotsById(city.city);
    const lots = lotsById(fresh.city);
    expect(lots.get(tid("App|App.Catalog.TypeBzz"))).toBe(lotsById(lastVisit().base.city).get(tid("App|App.Catalog.TypeC")));
    const moved = without(catalog, "TypeA", "TypeC").filter((t) => lots.get(tid(`App|App.Catalog.${t.name}`)) !== before.get(tid(`App|App.Catalog.${t.name}`)));
    expect(moved.length).toBeGreaterThan(8);
    expect(chronicleTo(print, now, fresh.plan).built).toBeUndefined();
    // Carried forward instead, the new buildings take the brownfield and the lot TypeA left (not one of the last visit).
    const carried = chronicleTo(print, now, build(now, city.plan).plan);
    expect(carried.built?.count).toBe(1);
  });

  it("follows the building field when it grew to the north, and no further", () => {
    const { list, city, print } = lastVisit();
    const now = [...list, type("TypeBz")];
    const next = build(now, city.plan);
    // Everything in the field moved 9 m to the south (a strip in the north): still the old brownfield.
    expect(chronicleTo(print, now, shifted(next.plan, CATALOG, 9)).built?.count).toBe(1);
    // Only the new building moved: it stands beside the brownfield, which is still free (as the plan lists no longer).
    const away = shifted(next.plan, CATALOG, 9, (id) => id === tid("App|App.Catalog.TypeBz"));
    expect(chronicleTo(print, now, away).built).toBeUndefined();
    // Half the buildings moved each their own way: laid out anew.
    let k = 0;
    const scattered = shifted(next.plan, CATALOG, 20, (id) => id !== tid("App|App.Catalog.TypeBz") && k++ % 2 === 0);
    expect(chronicleTo(print, now, scattered).built).toBeUndefined();
  });

  it("says nothing for a district where a brownfield of the last visit went with nothing on it", () => {
    const { list, city, print } = lastVisit("TypeC", "TypeF");
    const now = [...list, type("TypeBz")];
    const next = build(now, city.plan);
    expect(chronicleTo(print, now, next.plan).built?.count).toBe(1);
    // The lot of TypeF is no longer listed, and nothing stands on it: the plan was not carried forward.
    const { vacant: _v, ...cleared } = next.plan;
    expect(chronicleTo(print, now, cleared).built).toBeUndefined();
  });

  it("names a type moved here from another district", () => {
    const { list, city, print } = lastVisit();
    // OrderLine moves to the catalog as TypeBz: same members and file, another namespace and name.
    const moved: TypeSpec = { project: "App", ns: "App.Catalog", name: "TypeBz", members: 5 };
    const now = [...without(list, "OrderLine"), moved];
    const m = model(now);
    const line = makeModel([{ name: "App" }], [orders[1]!]).types[0]!;
    const t = m.types.find((x) => x.name === "TypeBz")!;
    t.files = line.files;
    t.metrics = line.metrics;
    const next = buildCity(m, { plan: city.plan });
    const r = chronicleOf(print, printOf(m, { plan: next.plan }), { since, plan: next.plan });
    expect(r.counts.moved + r.counts.renamed).toBe(1);
    expect(r.built).toMatchObject({ count: 1, moved: 1, types: [{ qualifiedName: "App.Catalog.TypeBz", moved: true }] });
    expect(chronicleBuiltLine(r.built!)).toBe("Brownfields built on (1 new building, 1 of them by a type moved here): App.Catalog.TypeBz = t:App|App.Catalog.TypeBz (App.Catalog in App, moved here).");
  });

  it("says nothing without the plan of the last visit or of now, or under another metric", () => {
    const { list, city, print } = lastVisit();
    const now = [...list, type("TypeBz")];
    const next = build(now, city.plan);
    // A print of an older version: no lots.
    const { lots: _l, ...older } = print;
    expect(chronicleTo(older, now, next.plan).built).toBeUndefined();
    expect(chronicleTo(printOf(model(list)), now, next.plan).built).toBeUndefined();
    // No plan of now.
    expect(chronicleOf(print, printOf(model(now)), { since }).built).toBeUndefined();
    expect(chronicleTo({ ...print, lots: { ...print.lots!, metric: "ccl-0" } }, now, next.plan).built).toBeUndefined();
    expect(builtOnBrownfields({ before: { ...print.lots!, metric: "ccl-0" }, beforeId: () => undefined, plan: next.plan, afterOf: (x) => x, beforeOf: (x) => x, groupAfterOf: (x) => x })).toBeNull();
  });

  it("follows a renamed district, and counts nothing when the same city is shown again", () => {
    const { list, city, print } = lastVisit();
    expect(chronicleTo(print, list, city.plan).built).toBeUndefined();
    const now = [...list, type("TypeBz")];
    const next = build(now, city.plan);
    // The namespace renamed: the plan follows (as the server does with `followPlan`), the district keeps its lots.
    const renamed = now.map((t) => (t.ns === "App.Catalog" ? { ...t, ns: "App.Shelf" } : t));
    const plan: CityPlan = { ...next.plan, ids: next.plan.ids.map((id) => id.replace("App.Catalog", "App.Shelf")) };
    const r = chronicleTo(print, renamed, plan);
    expect(r.districts.count.renamed).toBe(1);
    expect(r.built?.types).toEqual([{ id: tid("App|App.Shelf.TypeBz"), qualifiedName: "App.Shelf.TypeBz", districtId: "~n:p:App|App.Shelf", district: "App.Shelf in App" }]);
  });
});
