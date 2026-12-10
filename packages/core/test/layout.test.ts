import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkCity,
  decodeCity,
  encodeCity,
  Flag,
  FOOTPRINTS,
  LAYOUT,
  layoutSite,
  lotOf,
  NodeKind,
  Roof,
  type CityPackage,
  type CityPlan,
  type Model,
} from "@codecivitas/core";
import {
  Occupancy,
  packBlocks,
  packField,
  packRanks,
  packShelves,
  reserveShare,
  reserveStrip,
  widestYardAfter,
  type RankItem,
} from "../src/layout/pack.js";
import { readJson } from "./helpers.js";
import {
  countKind,
  lotsById,
  makeModel,
  nodeIndex,
  siblingConflicts,
  streetConflicts,
  tid,
  unchangedShare,
  type TypeSpec,
} from "./model-builder.js";

const shop = readJson<Model>("schema/examples/shop.model.json");
const bytes = (city: CityPackage) => JSON.stringify(encodeCity(city));

describe("layoutCity on the shop example", () => {
  const { city, plan, report, derived } = buildCity(shop);
  const at = nodeIndex(city);
  const lot = (id: string) => lotOf(city, at.get(id)!);

  it("gives a valid package with one node per project, district and type", () => {
    expect(checkCity(city)).toEqual([]);
    expect(city.stage).toBe("full");
    expect(countKind(city, NodeKind.Building)).toBe(shop.types.length);
    expect(countKind(city, NodeKind.City)).toBe(shop.projects.length);
    expect(countKind(city, NodeKind.Region)).toBe(2);
    expect(siblingConflicts(city)).toBe(0);
    expect(checkCity(decodeCity(JSON.parse(bytes(city))))).toEqual([]);
    expect(report).toMatchObject({ planUsed: false, kept: 0, moved: 0, placed: city.nodeCount });
    expect(plan.ids.length).toBe(city.nodeCount);
  });

  it("orders cities south to north by dependency rank, tests apart in the north or the east", () => {
    const [, coreZ, , coreD] = lot("p:Shop.Core");
    const [, webZ, , webD] = lot("p:Shop.Web");
    // Web depends on Core: its south edge is never further south, and it lies further north (z grows south).
    expect(webZ + webD).toBeLessThanOrEqual(coreZ + coreD);
    expect(webZ + webD / 2).toBeLessThan(coreZ + coreD / 2);
    const [srcX, srcZ, srcW] = lot("~r:src");
    const [testsX, testsZ, , testsD] = lot("~r:tests");
    expect(testsZ + testsD + 2 * LAYOUT.landGap <= srcZ || srcX + srcW + 2 * LAYOUT.landGap <= testsX).toBe(true);
  });

  it("sets flags, roofs, heights and colours", () => {
    const flags = (id: string) => city.flags[at.get(id)!]!;
    expect(flags("p:Shop.Reports") & Flag.NotAnalyzed).toBeTruthy();
    expect(flags("p:Shop.Core.Tests") & Flag.Test).toBeTruthy();
    expect(flags("t:Shop.Core.Tests|Shop.Core.Tests.InvoiceServiceTests") & Flag.Test).toBeTruthy();
    expect(flags("t:Shop.Core|Shop.Billing.IInvoiceStore") & Flag.Abstract).toBeTruthy();
    expect(flags("t:Shop.Core|Shop.Billing.InvoiceService.Line") & Flag.Nested).toBeTruthy();
    expect(flags("t:Shop.Web|Shop.Web.Generated.RouteTable") & Flag.Generated).toBeTruthy();
    expect(flags("t:Shop.Core|Shop.Billing.InvoiceService") & Flag.Landmark).toBeTruthy();
    const roof = (id: string) => city.roof[at.get(id)!];
    expect(roof("t:Shop.Core|Shop.Billing.IInvoiceStore")).toBe(Roof.Truss);
    expect(roof("t:Shop.Core|Shop.Billing.Invoice")).toBe(Roof.Gable);
    expect(roof("t:Shop.Core|Shop.Billing.InvoiceState")).toBe(Roof.Kiosk);
    expect(roof("t:Shop.Core|Shop.Billing.InvoiceService")).toBe(Roof.Flat);

    // Heights are linear in lines of code up to the cap; the one type above it carries a spire.
    const service = at.get("t:Shop.Core|Shop.Billing.InvoiceService")!;
    expect(shop.types[0]!.metrics.loc).toBeGreaterThan(derived.locCap);
    expect(flags("t:Shop.Core|Shop.Billing.InvoiceService") & Flag.Spire).toBeTruthy();
    expect(city.height[service]).toBe(LAYOUT.heightAtCap);
    expect(city.bounds.maxHeight).toBe(LAYOUT.heightAtCap);
    const tests = at.get("t:Shop.Core.Tests|Shop.Core.Tests.InvoiceServiceTests")!;
    expect(city.height[tests]).toBeCloseTo((154 / derived.locCap) * LAYOUT.heightAtCap, 4);
    expect(city.height[at.get("t:Shop.Web|Shop.Web.Generated.RouteTable")!]).toBe(LAYOUT.minHeight); // generated code does not count

    // Footprints by size class: 23 members = class 2, 3 members = class 1.
    expect(lot("t:Shop.Core|Shop.Billing.InvoiceService").slice(2)).toEqual([FOOTPRINTS[2], FOOTPRINTS[2]]);
    expect(lot("t:Shop.Core|Shop.Billing.IInvoiceStore").slice(2)).toEqual([FOOTPRINTS[1], FOOTPRINTS[1]]);

    // A city and everything in it share one colour; cities differ; the ground is colour 0.
    const colour = (id: string) => city.color[at.get(id)!]!;
    expect(colour("~root")).toBe(0);
    expect(colour("~r:src")).toBe(0);
    expect(colour("p:Shop.Core")).toBeGreaterThan(0);
    expect(colour("t:Shop.Core|Shop.Billing.Invoice")).toBe(colour("p:Shop.Core"));
    expect(colour("~n:p:Shop.Core|Shop.Tax")).toBe(colour("p:Shop.Core"));
    expect(colour("p:Shop.Web")).not.toBe(colour("p:Shop.Core"));
    expect(city.palette.every((c) => /^#[0-9a-f]{6}$/.test(c))).toBe(true);
  });

  it("places nested types next to their outer type", () => {
    const service = at.get("t:Shop.Core|Shop.Billing.InvoiceService")!;
    const line = at.get("t:Shop.Core|Shop.Billing.InvoiceService.Line")!;
    expect(line).toBe(service + 1);
    expect(city.parent[line]).toBe(city.parent[service]);
  });

  it("is deterministic and independent of the row order of the model", () => {
    expect(bytes(buildCity(shop).city)).toBe(bytes(city));
    const reversed: Model = { ...shop, projects: [...shop.projects].reverse(), types: [...shop.types].reverse(), edges: [...shop.edges].reverse() };
    expect(bytes(buildCity(reversed).city)).toBe(bytes(city));
  });
});

describe("the skyline of a district", () => {
  const specs = [20, 240, 60, 480, 100, 180].map((loc, i) => ({ project: "App", ns: "App.Core", name: `Type${i}`, members: 5, loc }));
  const built = buildCity(makeModel([{ name: "App" }], specs));
  const at = nodeIndex(built.city);
  const nodes = specs.map((s) => at.get(tid(`App|App.Core.${s.name}`))!);
  const bounds = nodes.reduce(
    (b, node) => {
      const [x, z, w, d] = lotOf(built.city, node);
      return { minX: Math.min(b.minX, x), minZ: Math.min(b.minZ, z), maxX: Math.max(b.maxX, x + w), maxZ: Math.max(b.maxZ, z + d) };
    },
    { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity },
  );
  const distance = (node: number) => {
    const [x, z, w, d] = lotOf(built.city, node);
    return Math.hypot(x + w / 2 - (bounds.minX + bounds.maxX) / 2, z + d / 2 - (bounds.minZ + bounds.maxZ) / 2);
  };

  it("keeps the tallest compatible buildings nearer the middle and uses wider streets", () => {
    for (const taller of nodes) {
      for (const shorter of nodes) if (built.city.height[taller]! > built.city.height[shorter]!) expect(distance(taller)).toBeLessThanOrEqual(distance(shorter) + 1e-9);
    }
    // ccl-6: at least 7 m between two buildings (one more than ccl-5), more between larger ones.
    expect(LAYOUT.buildingGap).toBe(7);
    expect(siblingConflicts(built.city, LAYOUT.buildingGap, [NodeKind.Building])).toBe(0);
    expect(streetConflicts(built.city)).toBe(0);
  });

  it("keeps that skyline on its own plan", () => {
    const again = buildCity(makeModel([{ name: "App" }], specs), { plan: built.plan });
    expect(bytes(again.city)).toBe(bytes(built.city));
    expect(again.report).toMatchObject({ planUsed: true, moved: 0, placed: 0 });
  });
});

describe("city plan", () => {
  const types: TypeSpec[] = [];
  for (const ns of ["App.Billing", "App.Catalog", "App.Shipping"]) {
    for (let i = 0; i < 14; i++) types.push({ project: "App", ns, name: `Type${String.fromCharCode(65 + i)}`, members: 2 + ((i * 7) % 19) });
  }
  types.push({ project: "Lib", ns: "Lib", name: "Util", members: 4 }, { project: "Lib", ns: "Lib", name: "Guard", members: 2 });
  const model = makeModel([{ name: "App" }, { name: "Lib" }], types, [["App|App.Billing.TypeA", "Lib|Lib.Util", "call", 3]]);
  const base = buildCity(model);
  const withTypes = (extra: TypeSpec[], without: string[] = []): Model => {
    const next = makeModel([{ name: "App" }, { name: "Lib" }], [...types, ...extra], [["App|App.Billing.TypeA", "Lib|Lib.Util", "call", 3]]);
    const gone = new Set(without.map(tid));
    return { ...next, types: next.types.filter((t) => !gone.has(t.id)), edges: next.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to)) };
  };

  it("reproduces the same city from the same model and plan, also after a JSON round trip", () => {
    const again = buildCity(model, { plan: base.plan });
    expect(bytes(again.city)).toBe(bytes(base.city));
    expect(again.plan).toEqual(base.plan);
    expect(again.report).toMatchObject({ planUsed: true, kept: base.city.nodeCount, moved: 0, placed: 0, relaid: [], extended: [] });
    const stored = JSON.parse(JSON.stringify(base.plan)) as CityPlan;
    expect(bytes(buildCity(model, { plan: stored }).city)).toBe(bytes(base.city));
  });

  it("puts a new class on building land without moving anything", () => {
    const next = buildCity(withTypes([{ project: "App", ns: "App.Billing", name: "TypeBNew", members: 6 }]), { plan: base.plan });
    expect(checkCity(next.city)).toEqual([]);
    expect(siblingConflicts(next.city, LAYOUT.buildingGap, [NodeKind.Building])).toBe(0);
    expect(streetConflicts(next.city)).toBe(0);
    expect(unchangedShare(base.city, next.city)).toBe(1);
    expect(next.report).toMatchObject({ kept: base.city.nodeCount, moved: 0, placed: 1, relaid: [], extended: [] });
    const at = nodeIndex(next.city);
    const added = at.get(tid("App|App.Billing.TypeBNew"))!;
    expect(next.city.parent[added]).toBe(at.get("~n:p:App|App.Billing"));
  });

  it("leaves a brownfield when a class is removed and reuses it later", () => {
    const removed = buildCity(withTypes([], ["App|App.Catalog.TypeC"]), { plan: base.plan });
    expect(unchangedShare(base.city, removed.city)).toBe(1);
    expect(removed.city.nodeCount).toBe(base.city.nodeCount - 1);
    const gone = lotsById(base.city).get(tid("App|App.Catalog.TypeC"))!;
    // A class of the same size that follows the removed one in the alphabet moves into its lot.
    const members = types.find((t) => t.ns === "App.Catalog" && t.name === "TypeC")!.members!;
    const reused = buildCity(withTypes([{ project: "App", ns: "App.Catalog", name: "TypeBz", members }], ["App|App.Catalog.TypeC"]), { plan: removed.plan });
    expect(lotsById(reused.city).get(tid("App|App.Catalog.TypeBz"))).toBe(gone);
    expect(unchangedShare(removed.city, reused.city)).toBe(1);
  });

  it("keeps a class in place when it changes its size class and there is room", () => {
    const grown = types.map((t) => (t.ns === "App.Shipping" && t.name === "TypeN" ? { ...t, members: 2 } : t));
    const next = buildCity(makeModel([{ name: "App" }, { name: "Lib" }], grown, [["App|App.Billing.TypeA", "Lib|Lib.Util", "call", 3]]), { plan: base.plan });
    expect(checkCity(next.city)).toEqual([]);
    const before = lotsById(base.city).get(tid("App|App.Shipping.TypeN"))!.split(",").map(Number);
    const after = lotsById(next.city).get(tid("App|App.Shipping.TypeN"))!.split(",").map(Number);
    expect(after[2]).toBe(FOOTPRINTS[0]);
    expect(before[2]).toBeGreaterThan(FOOTPRINTS[0]);
    expect(after.slice(0, 2)).toEqual(before.slice(0, 2)); // a smaller footprint always fits its old corner
    expect(next.report.moved).toBe(1);
    expect(unchangedShare(base.city, next.city)).toBeCloseTo(1 - 1 / base.city.nodeCount, 9);
  });

  it("gives a new namespace building land in its city and a new project land in the solution", () => {
    const next = buildCity(
      makeModel(
        [{ name: "App" }, { name: "Lib" }, { name: "Extra" }],
        [...types, { project: "App", ns: "App.Returns", name: "Refund" }, { project: "Extra", ns: "Extra", name: "Thing" }],
        [["App|App.Billing.TypeA", "Lib|Lib.Util", "call", 3]],
      ),
      { plan: base.plan },
    );
    expect(checkCity(next.city)).toEqual([]);
    expect(siblingConflicts(next.city)).toBe(0);
    const at = nodeIndex(next.city);
    expect(at.has("~n:p:App|App.Returns")).toBe(true);
    expect(at.has("p:Extra")).toBe(true);
    // Only the land may have grown; no existing building, district or city moved.
    const before = lotsById(base.city);
    const after = lotsById(next.city);
    for (const [id, lot] of before) if (id !== "~root") expect(after.get(id), id).toBe(lot);
  });

  it("lays a district out again only when it is full, and nothing outside it moves", () => {
    let current = base;
    let extra: TypeSpec[] = [];
    let relaid: string[] = [];
    for (let i = 0; i < 40 && relaid.length === 0; i++) {
      extra = [...extra, { project: "App", ns: "App.Catalog", name: `Zz${String(i).padStart(2, "0")}`, members: 5 }];
      const next = buildCity(withTypes(extra), { plan: current.plan });
      expect(checkCity(next.city)).toEqual([]);
      expect(siblingConflicts(next.city)).toBe(0);
      relaid = next.report.relaid;
      if (relaid.length === 0) expect(unchangedShare(current.city, next.city)).toBe(1);
      else {
        const before = lotsById(current.city);
        const after = lotsById(next.city);
        const catalog = nodeIndex(next.city).get("~n:p:App|App.Catalog")!;
        for (let n = 0; n < next.city.nodeCount; n++) {
          const id = next.city.strings[next.city.idRef[n]!]!;
          if (next.city.kind[n] !== NodeKind.Building || next.city.parent[n] === catalog || !before.has(id)) continue;
          expect(after.get(id), id).toBe(before.get(id));
        }
      }
      current = next;
    }
    expect(relaid).toEqual(["~n:p:App|App.Catalog"]);
    expect(extra.length).toBeGreaterThanOrEqual(3); // the building land took the first ones
  });

  it("lays a plan made with other measures out anew, its buildings in the order that plan had them", () => {
    const foreign: CityPlan = { ...base.plan, metric: "something-else" };
    const model = withTypes([{ project: "App", ns: "App.Billing", name: "Aaa" }]);
    const next = buildCity(model, { plan: foreign });
    const fresh = buildCity(model);
    // Its lots are not used; the buildings trade the lots of a fresh layout (`plan-carry.ts`), nothing else changes.
    expect(next.report.outdated).toMatchObject({ schema: base.plan.schema, metric: "something-else" });
    expect(next.report.planUsed).toBe(next.report.outdated!.moved > 0);
    expect(checkCity(next.city)).toEqual([]);
    const lots = (city: CityPackage) => Array.from({ length: city.nodeCount }, (_, i) => Array.from(city.lot.subarray(i * 4, i * 4 + 4)).join(",")).sort();
    expect(lots(next.city)).toEqual(lots(fresh.city));
    expect(next.plan.metric).toBe(fresh.plan.metric);
  });

  it("survives a plan of a quite different model", () => {
    const other = makeModel(
      [{ name: "App" }, { name: "Lib", folder: "libs" }, { name: "Zeta" }],
      [...types.slice(0, 9).map((t) => ({ ...t, members: 70 })), { project: "Zeta", ns: "Zeta.A.B", name: "Q" }, { project: "Lib", ns: "Lib.Deep", name: "Util" }],
    );
    const next = buildCity(other, { plan: base.plan });
    expect(checkCity(next.city)).toEqual([]);
    expect(siblingConflicts(next.city)).toBe(0);
    expect(bytes(buildCity(other, { plan: base.plan }).city)).toBe(bytes(next.city));
  });
});

describe("layoutSite", () => {
  const site = layoutSite({ source: { provider: "sln", solution: "Shop.sln" }, projects: shop.projects });

  it("stakes out a plot per project before the model is there", () => {
    expect(checkCity(site)).toEqual([]);
    expect(site.stage).toBe("site");
    expect(countKind(site, NodeKind.City)).toBe(shop.projects.length);
    expect(countKind(site, NodeKind.Region)).toBe(2);
    expect(countKind(site, NodeKind.Building) + countKind(site, NodeKind.District)).toBe(0);
    expect(siblingConflicts(site)).toBe(0);
    const at = nodeIndex(site);
    expect(lotOf(site, at.get("p:Shop.Core")!).slice(2)).toEqual([LAYOUT.sitePlot, LAYOUT.sitePlot]);
    expect(site.flags[at.get("p:Shop.Core.Tests")!]! & Flag.Test).toBeTruthy();
  });

  it("shows regions and cities at their known place when a plan exists", () => {
    const full = buildCity(shop);
    const known = layoutSite({ source: { provider: "sln", solution: "Shop.sln" }, projects: shop.projects }, { plan: full.plan });
    expect(checkCity(known)).toEqual([]);
    const lots = lotsById(full.city);
    for (let i = 0; i < known.nodeCount; i++) expect(lotsById(known).get(known.strings[known.idRef[i]!]!)).toBe(lots.get(known.strings[known.idRef[i]!]!));
    expect(known.nodeCount).toBe(1 + 2 + shop.projects.length);
  });
});

describe("packing", () => {
  it("stacks small items next to a deep one and keeps the order", () => {
    const w = [20, 4, 4, 4, 6, 6];
    const x = new Array<number>(6).fill(0);
    const z = new Array<number>(6).fill(0);
    const size = packShelves(w, w, 6, 3, 100, x, z);
    expect(size).toEqual({ w: 36, d: 20 });
    expect(x).toEqual([0, 23, 23, 23, 30, 30]);
    expect(z).toEqual([0, 0, 7, 14, 0, 9]);
    // A narrow limit wraps into rows.
    const rows: number[] = [];
    expect(packShelves(w, w, 6, 3, 20, x, z, rows)).toEqual({ w: 20, d: 20 + 3 + 4 + 3 + 6 });
    expect(rows).toEqual([0, 1, 4]);
  });

  it("keeps building land in every field: 15 to 25 percent, more only where one lot needs it", () => {
    for (const n of [1, 2, 3, 5, 8, 13, 21, 34, 55, 144, 377, 987]) {
      const sizes = Array.from({ length: n }, (_, i) => FOOTPRINTS[(i * 7 + (i % 5)) % (i % 11 === 0 ? 6 : 3)]!);
      const x = new Array<number>(n).fill(0);
      const z = new Array<number>(n).fill(0);
      const field = packField(sizes, n, x, z);
      const least = reserveStrip(widestYardAfter(sizes, n));
      let builtW = 0;
      let builtD = 0;
      const occupancy = new Occupancy(field.w, field.d);
      for (let i = 0; i < n; i++) {
        expect(occupancy.isFree(x[i]!, z[i]!, sizes[i]!), `n=${n}, building ${i}`).toBe(true);
        occupancy.mark(x[i]!, z[i]!, sizes[i]!);
        builtW = Math.max(builtW, x[i]! + sizes[i]!);
        builtD = Math.max(builtD, z[i]! + sizes[i]!);
      }
      const share = reserveShare({ w: builtW, d: builtD }, field);
      expect(share, `n=${n}`).toBeGreaterThanOrEqual(LAYOUT.reserveMin);
      const minimal = field.w - builtW === least || field.d - builtD === least;
      if (!minimal) expect(share, `n=${n}`).toBeLessThanOrEqual(LAYOUT.reserveMax);
      expect(field.w - builtW >= least || field.d - builtD >= least, `n=${n}`).toBe(true);
    }
  });

  it("packs districts without overlap", () => {
    const w = [60, 12, 12, 30, 9, 44, 18, 18, 18, 70];
    const d = [40, 10, 14, 30, 9, 21, 12, 30, 8, 16];
    const x = new Array<number>(10).fill(0);
    const z = new Array<number>(10).fill(0);
    const size = packBlocks(w, d, 10, 4, 1.3, x, z);
    for (let i = 0; i < 10; i++) {
      expect(x[i]! + w[i]!).toBeLessThanOrEqual(size.w);
      expect(z[i]! + d[i]!).toBeLessThanOrEqual(size.d);
      for (let j = i + 1; j < 10; j++) {
        const apart = x[i]! + w[i]! + 4 <= x[j]! || x[j]! + w[j]! + 4 <= x[i]! || z[i]! + d[i]! + 4 <= z[j]! || z[j]! + d[j]! + 4 <= z[i]!;
        expect(apart, `${i} and ${j}`).toBe(true);
      }
    }
  });

  it("orders ranks from south to north and sets tests apart", () => {
    const item = (rank: number, zone = 0, w = 40, d = 30): RankItem => ({ w, d, zone, rankSum: rank, rankCount: 1 });
    const strict = [item(0), item(0), item(0), item(1), item(1), item(1), item(2), item(2), item(2), item(0, 1)];
    const x = new Array<number>(strict.length).fill(0);
    const z = new Array<number>(strict.length).fill(0);
    packRanks(strict, 10, x, z);
    expect(new Set(z.slice(0, 3)).size).toBe(1);
    expect(z[3]! + 30).toBeLessThanOrEqual(z[0]!); // rank 1 north of rank 0
    expect(z[6]! + 30).toBeLessThanOrEqual(z[3]!);
    expect(z[9]! + 30 + 20).toBeLessThanOrEqual(z[6]!); // tests: double gap

    // A long chain of single projects would be a thin strip; ranks then share the land, still never decreasing
    // northwards: the south edge of a higher rank is never further south (more in land-shape.test.ts).
    const chain = Array.from({ length: 24 }, (_, i) => item(i));
    const cx = new Array<number>(24).fill(0);
    const cz = new Array<number>(24).fill(0);
    const size = packRanks(chain, 10, cx, cz);
    expect(size.d).toBeLessThan(size.w);
    for (let i = 1; i < 24; i++) expect(cz[i]!).toBeLessThanOrEqual(cz[i - 1]!);
  });
});
