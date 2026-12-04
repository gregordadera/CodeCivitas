import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkCity,
  complexityGroups,
  complexityLegend,
  complexityMetricFor,
  complexityRanking,
  complexitySummaryText,
  decodeCity,
  encodeCity,
  FIXED_BOUNDS,
  hottestGroups,
  memberComplexityTier,
  METRIC_MAX,
  METRIC_UNKNOWN,
  metricAvailability,
  metricValue,
  NodeKind,
  rateComplexity,
  tierRangeText,
  Tier,
  type CityPackage,
  type Model,
} from "../src/index.js";
import { generateModel } from "../../sample/src/generator.js";
import { readJson } from "./helpers.js";
import { makeModel } from "./model-builder.js";

const shop = () => readJson<Model>("schema/examples/shop.model.json");
const nodeOf = (city: CityPackage, id: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (city.strings[city.idRef[i]!] === id) return i;
  throw new Error(`no node ${id}`);
};

describe("metric columns in the city package", () => {
  it("carries each metric per building, unknown as unknown and never as 0", () => {
    const model = shop();
    const { city } = buildCity(model);
    expect(checkCity(city)).toEqual([]);
    const service = nodeOf(city, "t:Shop.Core|Shop.Billing.InvoiceService");
    const line = nodeOf(city, "t:Shop.Core|Shop.Billing.InvoiceService.Line");
    const store = nodeOf(city, "t:Shop.Core|Shop.Billing.IInvoiceStore");
    expect(metricValue(city, "complexity", service)).toBe(37);
    expect(metricValue(city, "lines", service)).toBe(412);
    expect(metricValue(city, "members", service)).toBe(23);
    // Line gives no complexity: unknown, not 0. An interface with complexity 0 is a fact.
    expect(city.complexity![line]).toBe(METRIC_UNKNOWN);
    expect(metricValue(city, "complexity", line)).toBeNull();
    expect(metricValue(city, "complexity", store)).toBe(0);
    // The provider reports no cognitive complexity: the column is left out.
    expect(city.cognitive).toBeUndefined();
    expect(metricValue(city, "cognitive", service)).toBeNull();
    // Members carry complexity: the most complex member of InvoiceService (Issue, 9).
    expect(metricValue(city, "complexityMax", service)).toBe(9);
    // IInvoiceStore has no members with a complexity, but complexity 0: its most complex member is 0, not unknown.
    expect(metricValue(city, "complexityMax", store)).toBe(0);
    // RateProvider has complexity 12 but no member with a value: not known.
    expect(metricValue(city, "complexityMax", nodeOf(city, "t:Shop.Core|Shop.Tax.RateProvider<TRegion>"))).toBeNull();
  });

  it("counts fan-out as distinct other types, whatever the kinds of the relations", () => {
    const model = makeModel(
      [{ name: "A" }],
      [
        { project: "A", ns: "A", name: "X" },
        { project: "A", ns: "A", name: "Y" },
        { project: "A", ns: "A", name: "Z" },
      ],
      [
        ["A|A.X", "A|A.Y", "call"],
        ["A|A.X", "A|A.Y", "use"],
        ["A|A.X", "A|A.Z", "inherit"],
        ["A|A.X", "A|A.X", "call"],
        ["A|A.Y", "A|A.Z"],
      ],
    );
    const { city } = buildCity(model);
    expect(metricValue(city, "fanOut", nodeOf(city, "t:A|A.X"))).toBe(2);
    expect(metricValue(city, "fanOut", nodeOf(city, "t:A|A.Y"))).toBe(1);
    expect(metricValue(city, "fanOut", nodeOf(city, "t:A|A.Z"))).toBe(0);
    expect(metricValue(city, "fanIn", nodeOf(city, "t:A|A.Z"))).toBe(2);
  });

  it("saturates at METRIC_MAX and survives the transport encoding", () => {
    const model = shop();
    model.types[0]!.metrics.complexity = 1e6;
    const { city } = buildCity(model);
    const back = decodeCity(JSON.parse(JSON.stringify(encodeCity(city))));
    for (const c of ["complexity", "complexityMax", "memberCount", "fanOut", "lines", "layer", "role"] as const) expect([...back[c]!]).toEqual([...city[c]!]);
    expect(back.layerInfo).toEqual(city.layerInfo);
    const service = nodeOf(back, model.types[0]!.id);
    expect(back.complexity![service]).toBe(METRIC_MAX);
    expect(rateComplexity(back, "complexity")!.atLeast).toBe(true);
  });

  it("writes nothing for building land and tells which metrics a package lacks", () => {
    const model = generateModel({ types: 300, seed: 3, members: false });
    const { city } = buildCity(model);
    const a = Object.fromEntries(metricAvailability(city).map((x) => [x.metric, x]));
    expect(a.complexity!.available).toBe(true);
    expect(a.complexityMax).toEqual({ metric: "complexityMax", available: false, missing: "members" });
    expect(a.cognitive!.missing).toBe("provider");
    expect(metricAvailability(null).every((x) => !x.available)).toBe(true);
  });
});

describe("tiers of the lens Complexity", () => {
  it("rates on the fixed scale, leaves generated code out and keeps unknown apart", () => {
    const { city } = buildCity(shop());
    const r = rateComplexity(city, "complexity")!;
    expect(r.scale).toBe("fixed");
    expect(r.bounds).toEqual([...FIXED_BOUNDS.complexity]);
    const at = (id: string) => r.tier[nodeOf(city, id)];
    expect(at("t:Shop.Core|Shop.Billing.InvoiceService")).toBe(3); // 37: 25–49
    expect(at("t:Shop.Web|Shop.Web.Controllers.InvoiceController")).toBe(2); // 15
    expect(at("t:Shop.Core|Shop.Billing.Invoice")).toBe(0);
    expect(at("t:Shop.Core|Shop.Billing.InvoiceService.Line")).toBe(Tier.Unknown);
    expect(at("t:Shop.Web|Shop.Web.Generated.RouteTable")).toBe(Tier.NotRated);
    expect(r.tier[0]).toBe(Tier.None);
    expect(r.unknown).toBe(2);
    expect(r.notRated).toBe(1);
    expect(r.counts.reduce((s, c) => s + c, 0)).toBe(r.rated);
    // Emphasis grows with the value and stays within 0..1.
    const e = (id: string) => r.emphasis[nodeOf(city, id)]!;
    expect(e("t:Shop.Core|Shop.Billing.InvoiceService")).toBeGreaterThan(e("t:Shop.Web|Shop.Web.Controllers.InvoiceController"));
    expect(e("t:Shop.Web|Shop.Web.Controllers.InvoiceController")).toBeGreaterThan(e("t:Shop.Core|Shop.Billing.Invoice"));
    for (const v of r.emphasis) expect(v).toBeGreaterThanOrEqual(0), expect(v).toBeLessThanOrEqual(1);
    expect(e("t:Shop.Core|Shop.Billing.InvoiceService.Line")).toBe(0);
    expect(complexitySummaryText(r)).toBe("cyclomatic complexity, fixed scale: 3 low (< 5), 0 moderate (5–9), 3 elevated (10–24), 1 high (25–49), 0 very high (50 or more); 2 not known, 1 generated, not rated");
  });

  it("names the ranges of the tiers", () => {
    expect([0, 1, 2, 3, 4].map((t) => tierRangeText(FIXED_BOUNDS.complexityMax, t))).toEqual(["< 6", "6–10", "11–20", "21–50", "51 or more"]);
    expect(tierRangeText([5, 6, 10, 20], 1)).toBe("5");
  });

  it("falls back to a scale relative to the solution when the fixed one puts 90 % or more into one tier", () => {
    const types = Array.from({ length: 40 }, (_, i) => ({ project: "A", ns: "A", name: `T${i}`, loc: 5 + i }));
    const model = makeModel([{ name: "A" }], types);
    const { city } = buildCity(model);
    // All below 50 lines: one tier on the fixed scale.
    expect(rateComplexity(city, "lines", "fixed")!.counts[0]).toBe(40);
    const r = rateComplexity(city, "lines")!;
    expect(r.scale).toBe("relative");
    expect(r.fixedShare).toBe(1);
    expect(r.bounds).toEqual([25, 35, 41, 43]);
    expect(Math.max(...r.counts) / r.rated).toBeLessThan(0.9);
    expect(complexitySummaryText(r)).toMatch(/^lines of code, relative to this solution \(the fixed scale put 100 % into one tier\): 20 low \(< 25\)/);
    // Forced fixed stays fixed; too few buildings stay fixed as well.
    expect(rateComplexity(city, "lines", "fixed")!.scale).toBe("fixed");
    const small = buildCity(makeModel([{ name: "A" }], types.slice(0, 10))).city;
    expect(rateComplexity(small, "lines")!.scale).toBe("fixed");
  });

  it("keeps the fixed scale when all values are equal: a relative one would not be better", () => {
    const types = Array.from({ length: 30 }, (_, i) => ({ project: "A", ns: "A", name: `T${i}`, loc: 7 }));
    const { city } = buildCity(makeModel([{ name: "A" }], types));
    expect(rateComplexity(city, "lines")!.scale).toBe("fixed");
  });

  it("rates every building as not known for a metric the package lacks", () => {
    const model = generateModel({ types: 200, seed: 5, members: false });
    const { city } = buildCity(model);
    const r = rateComplexity(city, "complexityMax")!;
    expect(r.available).toBe(false);
    expect(r.rated).toBe(0);
    expect(r.unknown + r.notRated).toBe(model.types.length);
    expect(complexitySummaryText(r)).toBe("most complex member: not known in this model");
    // Without complexity in the model the default metric is lines.
    for (const t of model.types) delete t.metrics.complexity;
    const bare = buildCity(model).city;
    expect(bare.complexity).toBeUndefined();
    expect(complexityMetricFor(bare, undefined)).toBe("lines");
    expect(complexityMetricFor(bare, "complexity")).toBe("complexity");
    expect(complexityMetricFor(city, undefined)).toBe("complexity");
  });

  it("gives legend rows with counts and shares, and a ranking for the list", () => {
    const { city } = buildCity(shop());
    const r = rateComplexity(city, "complexity")!;
    const legend = complexityLegend(r);
    expect(legend.map((l) => l.label)).toEqual(["low", "moderate", "elevated", "high", "very high", "not known", "generated, not rated"]);
    expect(legend.reduce((s, l) => s + l.share, 0)).toBeCloseTo(1);
    const top = complexityRanking(city, r, 2);
    expect(top.map((e) => city.strings[city.labelRef[e.node]!])).toEqual(["InvoiceService", "InvoiceController"]);
    expect(complexityRanking(city, r).length).toBe(r.rated);
    expect(complexityRanking(city, r, 0)).toEqual([]);
  });

  it("sums additive metrics per district and city, and takes the largest otherwise", () => {
    const { city } = buildCity(shop());
    const r = rateComplexity(city, "complexity")!;
    const g = complexityGroups(city, r);
    expect(g.total[0]).toBe(37 + 1 + 0 + 12 + 15 + 2 + 11);
    expect(g.hot[0]).toBe(1);
    expect(g.maxNode[0]).toBe(nodeOf(city, "t:Shop.Core|Shop.Billing.InvoiceService"));
    const districts = hottestGroups(city, g, NodeKind.District);
    expect(districts.length).toBe(1);
    expect(city.strings[city.labelRef[districts[0]!.node]!]).toBe("Billing");
    const fan = rateComplexity(city, "fanIn")!;
    const fg = complexityGroups(city, fan);
    expect(fg.total[0]).toBe(fg.max[0]);
  });

  it("rates a member by McCabe's bands", () => {
    expect([1, 5, 6, 10, 11, 20, 21, 50, 51].map(memberComplexityTier)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4]);
    expect(memberComplexityTier(undefined)).toBeNull();
    expect(memberComplexityTier(-1)).toBeNull();
  });

  it("spreads the sample of every size over the tiers: no tier holds 90 %", () => {
    for (const [types, members] of [[2000, true], [6000, false]] as const) {
      const { city } = buildCity(generateModel({ types, seed: 11, members }));
      for (const metric of ["complexity", "lines", "members", "fanIn", "fanOut", ...(members ? (["complexityMax"] as const) : [])] as const) {
        const r = rateComplexity(city, metric)!;
        expect(r.scale, metric).toBe("fixed");
        expect(Math.max(...r.counts) / r.rated, metric).toBeLessThan(0.8);
        expect(r.counts.filter((c) => c > 0).length, metric).toBeGreaterThanOrEqual(3);
      }
    }
  });
});
