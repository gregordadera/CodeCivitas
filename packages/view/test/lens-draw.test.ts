import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  classOf,
  Flag,
  NodeKind,
  rateComplexity,
  Tier,
  type CityPackage,
  type Model,
} from "@codecivitas/core";
import {
  complexityCard,
  complexityChipName,
  complexityChips,
  complexityHover,
  complexityKey,
  complexityLegendLine,
  complexityRowCount,
  complexityRows,
  floorComplexityLegend,
  floorComplexityText,
  FLOOR_NO_CODE,
  FLOOR_TIER_COLORS,
  metricOptions,
  paintComplexity,
  ratingOf,
  shownMetric,
  toggleComplexityList,
  DEFAULT_COMPLEXITY_LIST,
} from "../src/app/complexity.js";
import {
  complexityCarriers,
  floorTitle,
  layoutFloors,
  paintFloors,
  slabComplexity,
  type FloorPaintOptions,
} from "../src/app/floors.js";
import {
  layerOptions,
  layersCard,
  layersChips,
  layersKey,
  layersLegendLine,
  layersRowCount,
  layersRows,
  paintLayers,
  sharedOrigin,
  shownLayerMetric,
  toggleLayersList,
  DEFAULT_LAYERS_LIST,
} from "../src/app/layers.js";
import { dayPaint, paintTiers, tierInk } from "../src/app/lens-tiers.js";
import { CLASS_COLORS, classLook, TIER_STATE_COLORS, tierColor } from "../src/render/lens-ramp.js";
import { NodeState } from "../src/render/types.js";
import { keyLine, countText } from "../src/ui/lens-key.js";
import { makeModel } from "../../core/test/model-builder.js";
import { floorLegend } from "../src/ui/panels.js";
import type { Floor } from "../src/ui/code.js";
import { sampleCity } from "./helpers.js";

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const LINE = "t:Shop.Core|Shop.Billing.InvoiceService.Line";
const INVOICE = "t:Shop.Core|Shop.Billing.Invoice";
const CONTROLLER = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";

const shopModel = () => JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;
const shop: CityPackage = buildCity(shopModel()).city;
const nodeOf = (city: CityPackage, id: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (city.strings[city.idRef[i]!] === id) return i;
  throw new Error(`no node ${id}`);
};
const buildingsOf = (city: CityPackage) => [...Array(city.nodeCount).keys()].filter((i) => city.kind[i] === NodeKind.Building);

describe("tiered dusk (lens-tiers)", () => {
  it("leaves the city as it is without data", () => {
    const p = dayPaint();
    expect(p.daylight).toBe("day");
    expect(p.colors).toBeNull();
    expect(p.states).toBeNull();
  });

  it("paints tiers, 'not known' and 'not rated' each in their own way, and only buildings", () => {
    const city = shop;
    const tier = new Uint8Array(city.nodeCount).fill(Tier.None);
    const [a, b, c, d, e] = buildingsOf(city);
    tier[a!] = 0;
    tier[b!] = 1;
    tier[c!] = 4;
    tier[d!] = Tier.Unknown;
    tier[e!] = Tier.NotRated;
    tier[0] = 4; // the land: not a building, not painted
    const p = paintTiers(city, { tier });
    expect(p.daylight).toBe("dusk");
    expect(p.strongest).toBe(true);
    expect(p.states![a!]).toBe(NodeState.Dimmed);
    expect(p.states![b!]).toBe(0);
    expect(p.states![c!]).toBe(NodeState.Highlighted);
    expect(p.states![d!]).toBe(NodeState.Highlighted | NodeState.Hatched);
    expect(p.states![e!]).toBe(NodeState.Dimmed);
    expect(p.states![0]).toBe(0);
    expect(p.colors![0]).toBe(city.color[0]);
    expect(p.palette![p.colors![d!]!]).toBe(TIER_STATE_COLORS.unknown);
    expect(p.palette![p.colors![c!]!]).toBe(tierColor(4, (3 + 0.5) / 6)); // middle of the tier without emphasis
    // The strongest building of a district wins on the mini map: higher tiers have higher indices.
    expect(p.colors![c!]!).toBeGreaterThan(p.colors![b!]!);
    expect(p.colors![b!]!).toBeGreaterThan(p.colors![d!]!);
    // Untouched buildings (Tier.None) keep their colour of the package.
    const f = buildingsOf(city)[5]!;
    expect(p.colors![f]).toBe(city.color[f]);
    expect(tierInk(4)).toBe(tierColor(4, 1));
    expect(tierInk(0)).toMatch(/^#d/);
  });
});

describe("lens Complexity", () => {
  const service = nodeOf(shop, SERVICE);
  const line = nodeOf(shop, LINE);

  it("rates once per package and metric and paints once per rating", () => {
    expect(ratingOf(shop, "lines")).toBe(ratingOf(shop, "lines"));
    expect(paintComplexity(shop, "complexity")).toBe(paintComplexity(shop, "complexity"));
    expect(paintComplexity(shop, "lines")).not.toBe(paintComplexity(shop, "complexity"));
    expect(ratingOf(null, "lines")).toBeNull();
  });

  it("turns the city to dusk with the five highest named, 'at least' where capped", () => {
    const p = paintComplexity(shop, "complexity");
    const r = rateComplexity(shop, "complexity");
    expect(p.daylight).toBe("dusk");
    // The names go to production code, as look ranks: the test type with 11 is passed over.
    expect(p.labels.map((l) => l.text)).toEqual(["InvoiceService · 37", "InvoiceController · 15", "RateProvider<TRegion> · 12", "Program · 2", "Invoice · 1"]);
    expect(p.states![service]).toBe(NodeState.Highlighted);
    expect(r.tier[line]).toBe(Tier.Unknown);
    expect(p.states![line]).toBe(NodeState.Highlighted | NodeState.Hatched);
    // Generated code is dimmed, not hatched.
    for (const i of buildingsOf(shop)) if (r.tier[i] === Tier.NotRated) expect(p.states![i]).toBe(NodeState.Dimmed);
  });

  it("stays in daylight for a metric the package does not carry, and says why", () => {
    expect(paintComplexity(shop, "cognitive").daylight).toBe("day");
    expect(complexityLegendLine(shop, "cognitive")).toEqual([{ swatch: "none", text: "cognitive complexity not known in this model: the provider does not report it" }]);
    expect(complexityKey(shop, "cognitive").notes[0]).toMatch(/stays in daylight; choose another metric/);
    expect(complexityChips(shop, "cognitive")[0]!.text).toBe("cognitive: not known in this model");
    const rows = complexityRows(shop, "cognitive")!;
    expect(rows.rows).toEqual([]);
    expect(rows.empty).toMatch(/Choose another metric/);
  });

  it("offers every metric with a reason for those it cannot show", () => {
    const options = metricOptions(shop, "lines");
    expect(options.find((o) => o.metric === "cognitive")).toMatchObject({ available: false, reason: "not reported by the provider", on: false });
    expect(options.find((o) => o.metric === "lines")).toMatchObject({ available: true, on: true, label: "Lines" });
    expect(options.find((o) => o.metric === "complexity")!.label).toBe("Cyclomatic");
    // A model without members: the largest member cannot be known.
    const bare = sampleCity("S");
    expect(metricOptions(bare, "lines").find((o) => o.metric === "complexityMax")).toMatchObject({ available: false, reason: "needs members" });
    expect(complexityChipName("complexity")).toBe("Complexity · cyclomatic");
    expect(complexityChipName("complexityMax")).toBe("Complexity · max member");
    expect(shownMetric(shop, null)).toBe("complexity");
    expect(shownMetric(shop, "role")).toBe("complexity");
    expect(shownMetric(shop, "fanIn")).toBe("fanIn");
  });

  it("has a legend with every tier from the top, 'not known' hatched, 'generated' dimmed, and the scale", () => {
    const key = complexityKey(shop, "complexity");
    expect(key.title).toBe("Cyclomatic complexity · fixed scale");
    expect(key.rows.map((r) => r.label)).toEqual(["very high", "high", "elevated", "moderate", "low", "not known", "generated, not rated"]);
    expect(key.rows.map((r) => r.count)).toEqual([0, 1, 3, 0, 3, 2, 1]);
    expect(key.rows.find((r) => r.label === "not known")!.swatch).toBe("hatch-fill");
    expect(key.rows.find((r) => r.label === "low")!.barColor).toBeDefined();
    expect(key.notes.join(" ")).toMatch(/Fixed scale/);
    const line = complexityLegendLine(shop, "complexity");
    expect(line.map((i) => i.text)).toEqual(["cyclomatic complexity:", "very high 0", "high 1", "elevated 3", "moderate 0", "low 3", "not known 2"]);
    // The samples are the colours of the city at dusk; at night the dark ones are deeper, the glowing ones the same.
    expect(complexityKey(shop, "complexity", true).rows[0]!.color).toBe(key.rows[0]!.color);
    expect(complexityKey(shop, "complexity", true).rows[4]!.color).not.toBe(key.rows[4]!.color);
    expect(keyLine(key, 2).map((i) => i.text)).toEqual(["very high 0", "high 1"]);
    expect(countText(1520, 0.004)).toBe("1,520 · < 1 %");
  });

  it("says the relative scale where the fixed one says nothing", () => {
    // 40 types below 50 lines: one tier on the fixed scale, so the tiers become the quantiles of the solution.
    const types = Array.from({ length: 40 }, (_, i) => ({ project: "A", ns: "A", name: `T${i}`, loc: 5 + i }));
    const city = buildCity(makeModel([{ name: "A" }], types)).city;
    expect(rateComplexity(city, "lines")!.scale).toBe("relative");
    expect(complexityKey(city, "lines").title).toMatch(/relative to this solution/);
    expect(complexityLegendLine(city, "lines").at(-1)!.text).toBe("relative to this solution");
    expect(complexityChips(city, "lines").map((c) => c.text)).toContain("relative to this solution");
  });

  it("names value and tier under the pointer and on the card", () => {
    expect(complexityHover(shop, service, "complexity")).toBe("complexity 37 · high");
    expect(complexityHover(shop, line, "complexity")).toBe("complexity not known");
    expect(complexityHover(shop, 0, "complexity")).toBeNull();
    expect(complexityCard(shop, service, "complexity")).toEqual(["Cyclomatic complexity 37 · high (25–49)", "max member 9 · lines 412 · members 23 · fan-in 2 · fan-out 4"]);
    expect(complexityCard(shop, line, "complexity")![0]).toBe("Cyclomatic complexity: not known. The model gives no value for this type.");
    expect(complexityCard(shop, 0, "complexity")).toEqual(["1 of 7 types high or above · total complexity 78", "Most: InvoiceService (37, high)"]);
    expect(complexityChips(shop, "complexity")[0]!.text).toBe("complexity · 1 high or above");
  });

  it("lists types by value with the place last, filters and a line of totals", () => {
    // By default the list ranks outside tests, as look does, and says so: the shop has a test type.
    const list = complexityRows(shop, "complexity")!;
    expect(list.columns.map((c) => c.key)).toEqual(["name", "value", "tier", "where"]);
    expect(list.rows.map((r) => r.cells.name)).toEqual(["InvoiceService", "InvoiceController", "RateProvider<TRegion>", "Program", "Invoice", "IInvoiceStore"]);
    expect(list.title).toBe("6 types by cyclomatic complexity · outside tests");
    expect(list.chips!.find((c) => c.id === "tests")!.on).toBe(true);
    const all = complexityRows(shop, "complexity", toggleComplexityList(DEFAULT_COMPLEXITY_LIST, "tests"))!;
    expect(all.rows.map((r) => r.cells.name)).toEqual(["InvoiceService", "InvoiceController", "RateProvider<TRegion>", "InvoiceServiceTests", "Program", "Invoice", "IInvoiceStore"]);
    expect(all.title).toBe("7 types by cyclomatic complexity");
    expect(list.rows[0]!.shown).toEqual({ tier: "high" });
    expect(list.footer).toBe("7 rated · 1 high or above · total complexity 78 · 2 not known · 1 generated");
    const hot = complexityRows(shop, "complexity", toggleComplexityList(DEFAULT_COMPLEXITY_LIST, "hot"))!;
    expect(hot.rows.map((r) => r.cells.name)).toEqual(["InvoiceService"]);
    expect(hot.title).toBe("1 type by cyclomatic complexity · high or above, outside tests");
    expect(list.rows.some((r) => (shop.flags[r.index]! & Flag.Test) !== 0)).toBe(false);
    expect(complexityRowCount(shop, "complexity")).toBe(6);
    const districts = complexityRows(shop, "complexity", toggleComplexityList(DEFAULT_COMPLEXITY_LIST, "districts"))!;
    expect(districts.tabs!.find((t) => t.on)!.id).toBe("districts");
    expect(districts.rows.map((r) => [r.cells.name, r.shown!.hot, r.shown!.share, r.cells.top])).toEqual([["Billing", "1 of 3", "33 %", "InvoiceService"]]);
    expect(districts.columns.at(-1)!.key).toBe("where");
    expect(toggleComplexityList(DEFAULT_COMPLEXITY_LIST, "nothing")).toBe(DEFAULT_COMPLEXITY_LIST);
  });

  it("keeps a list per rating and settings, and counts its rows without building it", () => {
    const city = sampleCity("S");
    expect(complexityRows(city, "lines")).toBe(complexityRows(city, "lines"));
    for (const metric of ["lines", "members", "fanIn"] as const) {
      for (const tab of ["types", "districts"] as const) {
        for (const hot of [false, true]) {
          for (const hideTests of [false, true]) {
            const state = { tab, hot, hideTests };
            expect(complexityRowCount(city, metric, state), `${metric} ${tab} ${hot} ${hideTests}`).toBe(complexityRows(city, metric, state)!.rows.length);
          }
        }
      }
    }
    expect(complexityRowCount(shop, "cognitive")).toBe(0);
    expect(complexityRowCount(null, "lines")).toBeNull();
  });

  it("writes 'at least' for capped values", () => {
    const model = shopModel();
    const service = model.types.find((t) => t.id === SERVICE)!;
    service.metrics = { ...service.metrics, loc: 9_999_999 };
    const city = buildCity(model).city;
    const list = complexityRows(city, "lines")!;
    const top = list.rows[0]!;
    expect(top.cells.name).toBe("InvoiceService");
    expect(top.shown!.value).toMatch(/^at least /);
    expect(paintComplexity(city, "lines").labels[0]!.text).toMatch(/^InvoiceService · ≥ /);
  });
});

describe("lens Complexity: floors of the opened building", () => {
  const m = (name: string, start: number, kind: Floor["kind"], complexity?: number): Floor => ({ id: `m:${name}`, name, kind, access: "public", file: 0, start, end: start + 9, loc: 10, ...(complexity !== undefined ? { complexity } : {}) });
  const floors = [m("Run", 10, "method", 14), m("Small", 30, "method", 2), m("Ctor", 50, "constructor"), m("_field", 70, "field"), m("Name", 90, "property"), m("Changed", 110, "event")];
  const stack = layoutFloors(floors);
  const base: FloorPaintOptions = { node: 7, height: 40, lens: "complexity", file: 0, chosen: null, reading: null, hover: null, relations: null, typeId: "t:T" };

  it("colours by the member's tier, hatches real gaps and leaves fields and events plain", () => {
    const carriers = complexityCarriers(stack);
    expect([...carriers]).toEqual(["method"]);
    expect(stack.slabs.map((s) => slabComplexity(s, carriers))).toEqual([2, 0, "unknown", "none", "none", "none"]);
    const cut = paintFloors(stack, base);
    expect(cut.slabs.map((s) => s.color)).toEqual([FLOOR_TIER_COLORS[2], FLOOR_TIER_COLORS[0], TIER_STATE_COLORS.unknown, FLOOR_NO_CODE, FLOOR_NO_CODE, FLOOR_NO_CODE]);
    expect(cut.slabs.map((s) => s.hatched === true)).toEqual([false, false, true, false, false, false]);
  });

  it("counts a property as a gap once the provider gives properties a value in this type", () => {
    const withProperty = layoutFloors([...floors.slice(0, 4), m("Total", 90, "property", 3), m("Name", 110, "property")]);
    const carriers = complexityCarriers(withProperty);
    expect(slabComplexity(withProperty.slabs[5]!, carriers)).toBe("unknown");
  });

  it("names the complexity of a floor, 'no code paths' for a field, and has its legend", () => {
    expect(floorTitle(stack, 0, "T", { complexity: true })).toMatch(/· complexity 14 \(elevated\)$/);
    expect(floorTitle(stack, 2, "T", { complexity: true })).toMatch(/· complexity not known$/);
    expect(floorTitle(stack, 3, "T", { complexity: true })).toMatch(/· no code paths$/);
    expect(floorTitle(stack, 0, "T")).not.toMatch(/complexity/);
    expect(floorComplexityText(9)).toBe("complexity 9 (moderate)");
    expect(floorComplexityText(undefined)).toBe("complexity not known");
    const legend = floorComplexityLegend(true, true).map((i) => i.text);
    expect(legend[0]).toBe("floor: very high 51 or more");
    expect(legend.slice(-2)).toEqual(["complexity not known", "no code paths (field, event)"]);
    expect(floorLegend({ lens: "complexity", complexityUnknown: false, arcs: false, partial: false, counts: false }).map((i) => i.text)).not.toContain("complexity not known");
  });

  it("keeps the floor tiers apart and lighter than a floor without code", () => {
    expect(new Set(FLOOR_TIER_COLORS).size).toBe(FLOOR_TIER_COLORS.length);
    expect(FLOOR_TIER_COLORS).not.toContain(FLOOR_NO_CODE);
  });
});

describe("lens Layers", () => {
  const invoice = nodeOf(shop, INVOICE);
  const controller = nodeOf(shop, CONTROLLER);
  const service = nodeOf(shop, SERVICE);

  it("colours by layer by day with the pattern of the origin; tests and the unknown dimmed", () => {
    const p = paintLayers(shop, "layer");
    expect(p.daylight).toBe("day");
    expect(paintLayers(shop, "layer")).toBe(p);
    // Invoice: Domain from names, paler and dotted.
    expect(p.palette![p.colors![invoice]!]).toBe(classLook(2, "names").color);
    expect(p.states![invoice]).toBe(NodeState.Dotted);
    // InvoiceController: Presentation by the provider's rule, hatched in the full colour.
    expect(p.palette![p.colors![controller]!]).toBe(CLASS_COLORS[0]);
    expect(p.states![controller]).toBe(NodeState.Hatched);
    for (const i of buildingsOf(shop)) {
      if (classOf(shop, "layer", i) === null) expect(p.states![i], shop.strings[shop.labelRef[i]!]).toBe(NodeState.Dimmed);
    }
    // A district carries the layer most of its types have.
    const billing = shop.parent[invoice]!;
    expect(p.palette![p.colors![billing]!]).toBe(CLASS_COLORS[2]);
    expect(shownLayerMetric(null)).toBe("layer");
    expect(shownLayerMetric("lines")).toBe("layer");
    expect(shownLayerMetric("role")).toBe("role");
  });

  it("draws no pattern where every building has the same origin, and says it in words", () => {
    const model = shopModel();
    for (const t of model.types) {
      if (t.layer) t.layer = { ...t.layer, source: "rule" };
      else if (!(t.project ?? "").includes("Tests")) t.layer = { value: "Domain", source: "rule" };
    }
    const city = buildCity(model).city;
    expect(sharedOrigin(city, "layer")).toBe("provider");
    const p = paintLayers(city, "layer");
    for (const i of buildingsOf(city)) expect(p.states![i]! & (NodeState.Hatched | NodeState.Dotted)).toBe(0);
    expect(layersLegendLine(city, "layer").map((i) => i.text)).toContain("all derived by the provider");
    expect(layersChips(city, "layer").map((c) => c.text)).toContain("all derived by the provider");
  });

  it("has a legend line, a whole legend with how sure each layer is, and the rule's limits", () => {
    expect(sharedOrigin(shop, "layer")).toBeNull();
    expect(layersLegendLine(shop, "layer").map((i) => i.text)).toEqual(["Presentation 3", "Application 1", "Domain 5", "hatched: by the provider", "dotted: from names"]);
    const key = layersKey(shop, "layer");
    expect(key.title).toBe("Layers · colour by layer");
    const presentation = key.rows[0]!;
    expect(presentation).toMatchObject({ label: "Presentation", detail: "mixed", count: 3 });
    expect(presentation.parts!.map((p) => p.swatch)).toEqual(["hatch-fill", "dots"]);
    expect(key.rows.find((r) => r.label === "Domain")!.detail).toBe("from names");
    expect(key.rows.find((r) => r.label === "tests (no layer)")).toBeDefined();
    // Only the patterns that occur are explained; nothing here is certain.
    expect(key.rows.filter((r) => r.explain).map((r) => r.label)).toEqual(["hatched", "dotted, paler"]);
    expect(key.notes.join(" ")).toMatch(/a name can say one thing and the code do another/);
    expect(layersChips(shop, "layer").map((c) => c.text)).toEqual(["by layer · 3 layers", "none certain"]);
  });

  it("says 'Domain, derived from names' on the card, and why a test has no layer", () => {
    expect(layersCard(shop, invoice, "layer")).toEqual(["Layer: Domain, derived from names", "Role: Entity, inferred by the provider"]);
    expect(layersCard(shop, service, "role")![0]).toMatch(/^Role: Service/);
    const test = buildingsOf(shop).find((i) => (shop.flags[i]! & Flag.Test) !== 0)!;
    expect(layersCard(shop, test, "layer")![0]).toBe("A test: tests belong to no layer.");
    expect(layersCard(shop, 0, "layer")).toBeNull();
  });

  it("lists the types by layer, only the certain ones on request, and the cities that mix layers", () => {
    const list = layersRows(shop, "layer")!;
    expect(list.columns.map((c) => c.key)).toEqual(["name", "entry", "origin", "where"]);
    expect(list.rows.map((r) => r.shown!.entry)).toEqual(["Presentation", "Presentation", "Presentation", "Application", "Domain", "Domain", "Domain", "Domain", "Domain"]);
    expect(list.sections![0]!.title).toBe("Cities with more than one layer (1)");
    expect(list.sections![0]!.rows[0]!.cells).toMatchObject({ name: "Shop.Core", layers: "Domain 5, Application 1" });
    const certain = layersRows(shop, "layer", toggleLayersList(DEFAULT_LAYERS_LIST, "certain"))!;
    expect(certain.rows).toEqual([]);
    expect(certain.empty).toMatch(/every one is derived/);
    expect(layersRows(shop, "role", toggleLayersList(DEFAULT_LAYERS_LIST, "certain"))!.rows.map((r) => r.cells.name)).toEqual(["InvoiceController", "Program"]);
    expect(layersRows(shop, "layer")).toBe(list);
    for (const metric of ["layer", "role"] as const) for (const certainOnly of [false, true]) expect(layersRowCount(shop, metric, { certainOnly })).toBe(layersRows(shop, metric, { certainOnly })!.rows.length);
  });

  it("offers by layer and by role, and leaves the city as it is without entries", () => {
    expect(layerOptions(shop, "role").map((o) => [o.metric, o.available, o.on])).toEqual([["layer", true, false], ["role", true, true]]);
    const bare = sampleCity("S");
    const model = shopModel();
    for (const t of model.types) delete t.role;
    const noRoles = buildCity(model).city;
    expect(paintLayers(noRoles, "role").daylight).toBe("day");
    expect(paintLayers(noRoles, "role").states).toBeNull();
    expect(layersLegendLine(noRoles, "role")[0]!.text).toBe("no roles known: the model gives none");
    expect(layerOptions(noRoles, "layer").find((o) => o.metric === "role")!.available).toBe(false);
    expect(layersKey(noRoles, "role").notes.join(" ")).toMatch(/By layer shows 3 layers/);
    expect(bare.nodeCount).toBeGreaterThan(0);
  });
});

describe("lens Complexity without a finding", () => {
  it("says none is high or above, with a tick, and still names the low tiers in the legend line", () => {
    const small = buildCity(makeModel([{ name: "App" }], [{ project: "App", ns: "App", name: "A", loc: 12 }, { project: "App", ns: "App", name: "B", loc: 30 }])).city;
    const r = ratingOf(small, "lines")!;
    expect(r.counts.slice(3).reduce((a, b) => a + b, 0)).toBe(0);
    expect(complexityChips(small, "lines")[0]!.text).toBe("lines · none high or above ✓");
    const line = complexityLegendLine(small, "lines").map((i) => i.text);
    expect(line.slice(1, 6)).toEqual(["very high 0", "high 0", "elevated 0", expect.stringMatching(/^moderate /), expect.stringMatching(/^low /)]);
  });
});
