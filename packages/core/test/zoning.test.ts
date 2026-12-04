import { describe, expect, it } from "vitest";
import {
  BuildingForm,
  buildCity,
  checkCity,
  classifyBuilding,
  encodeCity,
  formOfKey,
  lotOf,
  NodeKind,
  Trait,
  zonedForm,
  zoningCardLines,
  type CityPackage,
  type LayoutZoning,
  type Model,
  type ZonedType,
  type ZoneRing,
} from "@codecivitas/core";
import { packRings, placeInField, placeSkylineInField, PlaceWant } from "../src/layout/zoning-pack.js";
import { readJson } from "./helpers.js";
import { makeModel, nodeIndex, siblingConflicts, tid, type TypeSpec } from "./model-builder.js";

const shop = readJson<Model>("schema/examples/shop.model.json");
const bytes = (city: CityPackage) => JSON.stringify(encodeCity(city));
const F = BuildingForm;

describe("zonedForm: who decides the form", () => {
  const rule = (input: Parameters<typeof classifyBuilding>[0]) => classifyBuilding(input);

  it("keeps facts of the kind and of the test project, whatever the zoning says", () => {
    const zoned: ZonedType = { user: F.Police, agent: F.Post };
    for (const kind of ["interface", "enum", "delegate"] as const) {
      const r = rule({ kind, name: "IOrderSync" });
      expect(zonedForm(r, kind, zoned)).toBe(r);
    }
    const test = rule({ kind: "class", name: "OrderSyncTests", inTest: true });
    expect(zonedForm(test, "class", zoned)).toBe(test);
  });

  it("puts the user before a role the model states as a fact, and the fact before the agent", () => {
    const fact = rule({ kind: "class", name: "OrdersController", role: { value: "Controller", source: "fact" } });
    expect(fact).toMatchObject({ form: F.Hall, guessed: false, by: "role" });
    expect(zonedForm(fact, "class", { agent: F.Customs })).toBe(fact);
    expect(zonedForm(fact, "class", { user: F.Customs, agent: F.Post })).toEqual({ form: F.Customs, guessed: false, by: "user" });
  });

  it("puts the agent before the rules, as a guess, and the user before the agent", () => {
    const named = rule({ kind: "class", name: "OrderSync" });
    expect(zonedForm(named, "class", { agent: F.Post })).toEqual({ form: F.Post, guessed: true, by: "agent" });
    expect(zonedForm(named, "class", { user: F.Factory, agent: F.Post })).toEqual({ form: F.Factory, guessed: false, by: "user" });
    // An inferred role is a rule: the agent may overrule it.
    const inferred = rule({ kind: "class", name: "CartController", role: { value: "Controller", source: "inferred" } });
    expect(zonedForm(inferred, "class", { agent: F.Customs }).form).toBe(F.Customs);
    // Records and static classes are rules of the kind, not the whole story.
    const record = rule({ kind: "record", name: "AuthOptions" });
    expect(zonedForm(record, "record", { user: F.Power }).form).toBe(F.Power);
    const statics = rule({ kind: "class", name: "Guard", isStatic: true });
    expect(zonedForm(statics, "class", { agent: F.Police }).form).toBe(F.Police);
  });

  it("leaves the rule when the zoning names no form", () => {
    const named = rule({ kind: "class", name: "InvoiceRepository" });
    expect(zonedForm(named, "class", { place: "square" })).toBe(named);
    expect(zonedForm(named, "class", undefined)).toBe(named);
  });

  it("knows the forms by their keys", () => {
    expect(formOfKey("post")).toBe(F.Post);
    expect(formOfKey("customs")).toBe(F.Customs);
    expect(formOfKey("bank")).toBeUndefined();
  });
});

describe("layout with zoning", () => {
  const types: TypeSpec[] = [];
  for (const ns of ["App.Billing", "App.Catalog", "App.Shipping"]) {
    for (let i = 0; i < 14; i++) types.push({ project: "App", ns, name: `Type${String.fromCharCode(65 + i)}`, members: 2 + ((i * 7) % 19) });
  }
  types.push({ project: "App", ns: "App.Billing", name: "IBilling", kind: "interface", members: 3 });
  const model = makeModel([{ name: "App" }], types);
  const base = buildCity(model);
  const at = nodeIndex(base.city);
  const node = (ref: string) => at.get(tid(ref))!;
  const zoningOf = (types: [string, ZonedType][], districts: [string, ZoneRing][] = []): LayoutZoning => ({
    types: new Map(types.map(([ref, z]) => [tid(ref), z])),
    districts: new Map(districts),
  });

  it("is the same city byte for byte without zoning, with null and with empty zoning", () => {
    for (const m of [shop, model]) {
      const plain = bytes(buildCity(m).city);
      expect(bytes(buildCity(m, { zoning: null }).city)).toBe(plain);
      expect(bytes(buildCity(m, { zoning: {} }).city)).toBe(plain);
      expect(bytes(buildCity(m, { zoning: { types: new Map(), districts: new Map() } }).city)).toBe(plain);
      // Entries for IDs the model does not know change nothing either.
      expect(bytes(buildCity(m, { zoning: { types: new Map([["t:Gone|Gone.Type", { user: F.Post, place: "square" }]]), districts: new Map([["~n:p:Gone|Gone", "core"]]) } }).city)).toBe(plain);
      const planned = buildCity(m);
      expect(bytes(buildCity(m, { plan: planned.plan, zoning: {} }).city)).toBe(plain);
    }
  });

  it("gives the form of the user and of the agent, and marks only the agent's as a guess", () => {
    const { city } = buildCity(model, { zoning: zoningOf([["App|App.Billing.TypeA", { user: F.Post }], ["App|App.Billing.TypeB", { agent: F.Police }], ["App|App.Billing.IBilling", { user: F.Police }]]) });
    expect(checkCity(city)).toEqual([]);
    const a = node("App|App.Billing.TypeA");
    const b = node("App|App.Billing.TypeB");
    const i = node("App|App.Billing.IBilling");
    expect(city.form![a]).toBe(F.Post);
    expect(city.traits![a]! & Trait.Guessed).toBe(0);
    expect(city.form![b]).toBe(F.Police);
    expect(city.traits![b]! & Trait.Guessed).toBe(Trait.Guessed);
    // An interface stays a framework.
    expect(city.form![i]).toBe(F.Frame);
    // The form does not move anything.
    expect([...city.lot]).toEqual([...base.city.lot]);
  });

  it("moves a building to the square and one to the edge by trading lots of the same footprint", () => {
    const district = base.city.parent[node("App|App.Billing.TypeA")]!;
    const kids: number[] = [];
    for (let k = district + 1; k < base.city.subtreeEnd[district]!; k++) if (base.city.kind[k] === NodeKind.Building && base.city.parent[k] === district) kids.push(k);
    const box = (city: CityPackage, k: number) => lotOf(city, k);
    const bounds = kids.reduce((b, k) => {
      const [x, z, w, d] = box(base.city, k);
      return { x0: Math.min(b.x0, x), z0: Math.min(b.z0, z), x1: Math.max(b.x1, x + w), z1: Math.max(b.z1, z + d) };
    }, { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity });
    const toMiddle = (city: CityPackage, k: number) => {
      const [x, z, w, d] = box(city, k);
      return Math.hypot(x + w / 2 - (bounds.x0 + bounds.x1) / 2, z + d / 2 - (bounds.z0 + bounds.z1) / 2);
    };
    const toBorder = (city: CityPackage, k: number) => {
      const [x, z, w, d] = box(city, k);
      return Math.min(x - bounds.x0, bounds.x1 - x - w, z - bounds.z0, bounds.z1 - z - d);
    };
    // Pick a building of a shared footprint that is not in the middle, and one that is not at the edge.
    const size = (k: number) => box(base.city, k)[2];
    const shared = kids.filter((k) => kids.some((o) => o !== k && size(o) === size(k)));
    const far = [...shared].sort((p, q) => toMiddle(base.city, q) - toMiddle(base.city, p))[0]!;
    const inner = [...shared].filter((k) => k !== far).sort((p, q) => toBorder(base.city, q) - toBorder(base.city, p))[0]!;
    const ref = (k: number) => base.city.strings[base.city.idRef[k]!]!;
    const zoning: LayoutZoning = { types: new Map<string, ZonedType>([[ref(far), { place: "square" }], [ref(inner), { place: "edge" }]]) };
    const zoned = buildCity(model, { zoning });
    expect(checkCity(zoned.city)).toEqual([]);
    expect(siblingConflicts(zoned.city)).toBe(0);
    const same = kids.filter((k) => size(k) === size(far));
    expect(toMiddle(zoned.city, far)).toBe(Math.min(...same.map((k) => toMiddle(base.city, k))));
    const sameInner = kids.filter((k) => size(k) === size(inner));
    expect(toBorder(zoned.city, inner)).toBeLessThanOrEqual(toBorder(base.city, inner));
    // The lot nearest the border among those of its footprint, except the one the square took.
    const squareLot = lotOf(zoned.city, far).join(",");
    expect(toBorder(zoned.city, inner)).toBe(Math.min(...sameInner.filter((k) => lotOf(base.city, k).join(",") !== squareLot).map((k) => toBorder(base.city, k))));
    // The district keeps its size; the set of lots is the same.
    const lots = (city: CityPackage) => kids.map((k) => lotOf(city, k).join(",")).sort();
    expect(lots(zoned.city)).toEqual(lots(base.city));
    expect(lotOf(zoned.city, district)).toEqual(lotOf(base.city, district));

    // With the plan of the zoned city the same zoning moves nothing: settled.
    const again = buildCity(model, { plan: zoned.plan, zoning });
    expect(bytes(again.city)).toBe(bytes(zoned.city));
    expect(again.report).toMatchObject({ moved: 0, placed: 0 });
    // Zoning added later, on the plan of the city without it: the same trades, nothing else moves.
    const later = buildCity(model, { plan: base.plan, zoning });
    expect(lots(later.city)).toEqual(lots(base.city));
    expect(lotOf(later.city, far)).toEqual(lotOf(zoned.city, far));
  });

  it("orders districts by ring in bands (the substitute form): core in the north, edge in the south, and lays them out again once when a ring changes", () => {
    const districts = ["App.Billing", "App.Catalog", "App.Shipping"].map((ns) => [...at.keys()].find((id) => id.startsWith("~") && id.endsWith(`|${ns}`))!);
    expect(districts.every((d) => d !== undefined)).toBe(true);
    const [billing, catalog, shipping] = districts as [string, string, string];
    const zoning: LayoutZoning = { districts: new Map<string, ZoneRing>([[shipping, "core"], [billing, "edge"]]), ringForm: "bands" };
    const z = (city: CityPackage, id: string) => lotOf(city, nodeIndex(city).get(id)!);
    const check = (city: CityPackage) => {
      const [, sz, , sd] = z(city, shipping);
      const [, cz, , cd] = z(city, catalog);
      const [, bz] = z(city, billing);
      expect(sz + sd).toBeLessThanOrEqual(cz);
      expect(cz + cd).toBeLessThanOrEqual(bz);
    };
    const fresh = buildCity(model, { zoning });
    expect(checkCity(fresh.city)).toEqual([]);
    expect(siblingConflicts(fresh.city)).toBe(0);
    check(fresh.city);
    // On the plan of the city without zoning: laid out again, by ring.
    const later = buildCity(model, { plan: base.plan, zoning });
    check(later.city);
    expect(siblingConflicts(later.city)).toBe(0);
    // Then settled: the same zoning on its own plan keeps every lot.
    const again = buildCity(model, { plan: later.plan, zoning });
    expect(bytes(again.city)).toBe(bytes(later.city));
    expect(again.report).toMatchObject({ moved: 0, placed: 0 });
    // The buildings inside keep their places in their district.
    const inDistrict = (city: CityPackage, ref: string) => {
      const k = nodeIndex(city).get(tid(ref))!;
      const [x, zz] = lotOf(city, k);
      const [px, pz] = lotOf(city, city.parent[k]!);
      return [x - px, zz - pz];
    };
    expect(inDistrict(later.city, "App|App.Shipping.TypeC")).toEqual(inDistrict(base.city, "App|App.Shipping.TypeC"));
  });
});

describe("zoning in the packing", () => {
  it("puts taller buildings nearer the middle without changing the compatible lots", () => {
    const sizes = [6, 6, 10, 6, 6, 10];
    const heights = [8, 45, 60, 12, 30, 5];
    const x = [0, 9, 18, 31, 40, 49];
    const z = [0, 0, 0, 0, 0, 0];
    const lots = () => sizes.map((s, k) => `${x[k]},${z[k]},${s}`).sort();
    const before = lots();

    expect(placeSkylineInField(sizes, heights, sizes.length, x, z)).toBeGreaterThan(0);
    expect(lots()).toEqual(before);
    // Of the 6 m lots, the tallest takes the one nearest the middle of the complete field; the next tallest follows.
    expect(x[1]).toBe(31);
    expect(x[4]).toBe(40);
    // The 10 m buildings trade only with one another; the taller one gets their more central lot.
    expect(x[2]).toBe(18);
    expect(x[5]).toBe(49);
  });

  it("placeInField trades lots of one footprint only, and is settled on its own result", () => {
    // A row of five 6 m lots and one 10 m lot.
    const sizes = [6, 6, 6, 6, 6, 10];
    const x = [0, 8, 16, 24, 32, 40];
    const z = [0, 0, 0, 0, 0, 0];
    const want = [PlaceWant.Square, 0, 0, 0, PlaceWant.Edge, PlaceWant.Square];
    const lots = () => sizes.map((s, k) => `${x[k]},${z[k]},${s}`).sort();
    const before = lots();
    expect(placeInField(sizes, 6, x, z, want)).toBeGreaterThan(0);
    expect(lots()).toEqual(before);
    // The middle of the built-up part (0..50) is at 25: the 6 m lot at 24 is nearest.
    expect(x[0]).toBe(24);
    // Every lot touches the northern border; of those the outermost is at 0, and building 4 takes it.
    expect(x[4]).toBe(0);
    // The only 10 m building stays.
    expect(x[5]).toBe(40);
    const settled = [...x];
    expect(placeInField(sizes, 6, x, z, want)).toBe(0);
    expect(x).toEqual(settled);
    expect(placeInField(sizes, 6, x, z, [0, 0, 0, 0, 0, 0])).toBe(0);
  });

  it("packRings stacks bands north to south", () => {
    const w = [20, 20, 20, 20, 20];
    const d = [10, 10, 10, 10, 10];
    const ring = [2, -1, 0, 1, 0];
    const x = new Array<number>(5).fill(0);
    const z = new Array<number>(5).fill(0);
    const size = packRings(w, d, 5, ring, 4, 1, x, z);
    const boxes = w.map((wk, k) => ({ x: x[k]!, z: z[k]!, w: wk, d: d[k]! }));
    // Every item with a ring lies wholly north of every item with an outer ring (no ring packs with the middle).
    const level = (k: number) => (ring[k]! < 0 ? 1 : ring[k]!);
    for (let a = 0; a < 5; a++) for (let b = 0; b < 5; b++) if (level(a) < level(b)) expect(boxes[a]!.z + boxes[a]!.d).toBeLessThanOrEqual(boxes[b]!.z);
    expect(Math.max(...boxes.map((b) => b.z + b.d))).toBe(size.d);
    expect(z[2]).toBe(0);
    expect(z[0]).toBe(Math.max(...z));
  });
});

describe("zoningCardLines", () => {
  const t = "2026-11-26T10:00:00.000Z";
  it("says who chose, and marks the agent's words as its own", () => {
    expect(zoningCardLines({ form: { by: "user", at: t, value: "post" } }, "post office", "Claude")).toEqual([{ text: "Building: post office, set by you", agent: false }]);
    expect(zoningCardLines({ form: { by: "user", at: t, value: "post", reason: "sends the invoices" } }, "post office", null)[0]!.text).toBe("Building: post office, set by you (sends the invoices)");
    const agent = { by: "agent" as const, agent: "Codex", at: t, reason: "calls the payment provider" };
    expect(zoningCardLines({ form: { ...agent, value: "customs" }, place: { ...agent, value: "edge" } }, "customs gate", "Claude")).toEqual([
      { text: "✦ Building: customs gate at the edge of its district, suggested by Codex: calls the payment provider", agent: true },
    ]);
    expect(zoningCardLines({ form: { by: "user", at: t, value: "post" }, place: { by: "agent", at: t, value: "square" } }, "post office", null)).toEqual([
      { text: "Building: post office, set by you", agent: false },
      { text: "✦ Stands at the square of its district, suggested by your agent", agent: true },
    ]);
    expect(zoningCardLines({ form: { by: "user", at: t, value: "warehouse", overruled: true } }, "framework", null)[0]!.text).toBe("Building: warehouse, set by you; the model keeps it a framework");
    expect(zoningCardLines({ form: { by: "agent", at: t, value: "customs", overruled: true } }, "town hall", "Claude")[0]!.text).toBe("✦ Building: customs gate, suggested by Claude; the model keeps it a town hall");
  });
});
