import { describe, expect, it } from "vitest";
import {
  buildCity,
  CHURN_BOUNDS,
  CHURN_UNKNOWN,
  ChurnBit,
  churnCountsText,
  churnFits,
  churnLegend,
  churnRanking,
  churnRangeText,
  churnState,
  churnStateText,
  churnThinText,
  churnWindowText,
  decodeChurn,
  encodeChurn,
  Flag,
  HOT_TIER,
  hotspotGroups,
  hotspotLegend,
  hotspotMetricFor,
  hotspotRangeText,
  hotspotRanking,
  hotspotUnknownOf,
  hottestHotspotGroups,
  isGeneratedFile,
  lensMetricOf,
  NodeKind,
  rateChurn,
  rateComplexity,
  rateHotspots,
  sweepThreshold,
  Tier,
  type CityChurn,
  type CityPackage,
  type ChurnInfo,
  type Model,
} from "../src/index.js";
import { readJson } from "./helpers.js";

const shop = () => readJson<Model>("schema/examples/shop.model.json");
const nodeOf = (city: CityPackage, id: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (city.strings[city.idRef[i]!] === id) return i;
  throw new Error(`no node ${id}`);
};
const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const LINE = "t:Shop.Core|Shop.Billing.InvoiceService.Line";
const INVOICE = "t:Shop.Core|Shop.Billing.Invoice";
const STORE = "t:Shop.Core|Shop.Billing.IInvoiceStore";
const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";
const CONTROLLER = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";
const PROGRAM = "t:Shop.Web|Shop.Web.Program";
const ROUTES = "t:Shop.Web|Shop.Web.Generated.RouteTable";
const TESTS = "t:Shop.Core.Tests|Shop.Core.Tests.InvoiceServiceTests";

function info(city: CityPackage, over: Partial<ChurnInfo> = {}): ChurnInfo {
  return {
    ...churnState(city, "none").info,
    state: "ready",
    head: "a1b2c3d",
    headAt: "2026-11-27T10:00:00.000Z",
    from: "2025-11-27T10:00:00.000Z",
    oldest: "2025-12-01T10:00:00.000Z",
    commits: 140,
    counted: 120,
    sweeping: 2,
    sweepFrom: 20,
    moves: 1,
    authors: 5,
    ...over,
  };
}

/** A history by hand: changes per type ID (absent: 0; null: not known). */
function churnFor(city: CityPackage, changes: Record<string, number | null>, over: Partial<ChurnInfo> = {}): CityChurn {
  const n = city.nodeCount;
  const c: CityChurn = { info: info(city, over), changes: new Uint16Array(n), authors: new Uint8Array(n), lastDay: new Uint16Array(n), bits: new Uint8Array(n) };
  for (const [id, v] of Object.entries(changes)) {
    const i = nodeOf(city, id);
    c.changes![i] = v === null ? CHURN_UNKNOWN : v;
    c.authors![i] = v ? 2 : 0;
    c.lastDay![i] = v ? 20_000 : 0;
  }
  return c;
}

describe("the history beside the city package", () => {
  it("travels as base64 columns and belongs only to a city of its length", () => {
    const { city } = buildCity(shop());
    const churn = churnFor(city, { [SERVICE]: 30, [LINE]: null });
    churn.bits![nodeOf(city, SERVICE)] = ChurnBit.Shared | ChurnBit.Partial;
    const back = decodeChurn(JSON.parse(JSON.stringify(encodeChurn(churn))));
    expect(back.info).toEqual(churn.info);
    expect([...back.changes!]).toEqual([...churn.changes!]);
    expect([...back.authors!]).toEqual([...churn.authors!]);
    expect([...back.lastDay!]).toEqual([...churn.lastDay!]);
    expect([...back.bits!]).toEqual([...churn.bits!]);
    expect(churnFits(city, back)).toBe(true);
    // Pending and none carry no columns.
    expect(encodeChurn(churnState(city, "pending"))).toEqual({ info: churnState(city, "pending").info });
    expect(churnFits(city, churnState(city, "pending"))).toBe(false);
    // Another city (a re-layout with other nodes): stale.
    const other = { ...city, nodeCount: city.nodeCount + 1 };
    expect(churnFits(other, churn)).toBe(false);
  });

  it("finds sweeping commits by size and generated files by name", () => {
    expect(sweepThreshold(10)).toBe(20);
    expect(sweepThreshold(408)).toBe(102);
    expect(sweepThreshold(1_992)).toBe(498);
    expect(sweepThreshold(100_000)).toBe(500);
    for (const p of ["src/A/Form1.Designer.cs", "obj/X.g.cs", "Properties/AssemblyInfo.cs", "a/b.G.I.CS", "Gen.generated.cs", "x.AssemblyAttributes.cs"]) expect(isGeneratedFile(p)).toBe(true);
    for (const p of ["src/Designer.cs", "src/GlobalUsings.cs", "src/AssemblyInfoReader.cs", "src/a.cs"]) expect(isGeneratedFile(p)).toBe(false);
  });
});

describe("tiers of the changes", () => {
  it("rates on a fixed scale, unknown apart, generated not rated, and never relative", () => {
    const { city } = buildCity(shop());
    const r = rateChurn(city, churnFor(city, { [SERVICE]: 30, [INVOICE]: 1, [STORE]: 2, [RATES]: 9, [CONTROLLER]: 10, [LINE]: null }))!;
    expect(r.available).toBe(true);
    expect(r.bounds).toEqual([...CHURN_BOUNDS]);
    expect(r.tier[nodeOf(city, SERVICE)]).toBe(4);
    expect(r.tier[nodeOf(city, INVOICE)]).toBe(0);
    expect(r.tier[nodeOf(city, STORE)]).toBe(1);
    expect(r.tier[nodeOf(city, RATES)]).toBe(2);
    expect(r.tier[nodeOf(city, CONTROLLER)]).toBe(3);
    expect(r.tier[nodeOf(city, LINE)]).toBe(Tier.Unknown);
    expect(r.tier[nodeOf(city, ROUTES)]).toBe(Tier.NotRated);
    expect(r.max).toBe(30);
    expect(r.maxNode).toBe(nodeOf(city, SERVICE));
    // Most buildings unchanged: still the fixed scale (stability is the finding).
    const calm = rateChurn(city, churnFor(city, {}))!;
    expect(calm.counts[0]).toBe(calm.rated);
    expect(calm.bounds).toEqual([...CHURN_BOUNDS]);
    expect(churnRangeText(0)).toBe("0–1");
    expect(churnRangeText(3)).toBe("10–24");
    expect(churnRangeText(4)).toBe("25 or more");
    expect(churnLegend(r).map((x) => [x.label, x.range, x.count])).toEqual([
      ["rarely", "0–1", r.counts[0]],
      ["now and then", "2–4", 1],
      ["regularly", "5–9", 1],
      ["often", "10–24", 1],
      ["very often", "25 or more", 1],
      ["not known", "", 1],
    ]);
    // Without a history every building is not known, never "rarely".
    const none = rateChurn(city, churnState(city, "none", "no-repository"))!;
    expect(none.available).toBe(false);
    expect(none.rated).toBe(0);
    expect(none.unknown).toBe(none.rated + none.unknown);
  });
});

describe("hotspots: complicated and changed often", () => {
  it("takes the lower of complexity tier and change tier", () => {
    const { city } = buildCity(shop());
    // InvoiceService complexity 37 (high) and 30 changes (very often): high, a hotspot. RateProvider 12 (elevated) with 2
    // changes: moderate. The controller 15 (elevated), 10 changes (often): elevated. Program 2 (low), 40 changes: low.
    const churn = churnFor(city, { [SERVICE]: 30, [RATES]: 2, [CONTROLLER]: 10, [PROGRAM]: 40, [LINE]: null, [TESTS]: 26 });
    const r = rateHotspots(city, churn)!;
    expect(r.metric).toBe("complexity");
    const c = rateComplexity(city, "complexity")!;
    for (const id of [SERVICE, RATES, CONTROLLER, PROGRAM, TESTS]) {
      const i = nodeOf(city, id);
      expect(r.tier[i]).toBe(Math.min(c.tier[i]!, r.changes.tier[i]!));
    }
    expect(r.tier[nodeOf(city, SERVICE)]).toBe(3);
    expect(r.hot).toBe(1);
    expect(r.tier[nodeOf(city, RATES)]).toBe(1);
    expect(r.tier[nodeOf(city, PROGRAM)]).toBe(0);
    // A change magnet that is simple is no hotspot, nor complex code nobody touches.
    expect(r.tier[nodeOf(city, INVOICE)]).toBe(0);
    // Unknown stays unknown, and says why.
    expect(r.tier[nodeOf(city, LINE)]).toBe(Tier.Unknown);
    expect(hotspotUnknownOf(r, nodeOf(city, LINE))).toBe("history");
    expect(hotspotUnknownOf(r, nodeOf(city, "t:Shop.Core|Shop.Billing.InvoiceState"))).toBe("complexity");
    expect(r.unknownHistory).toBe(1);
    expect(r.unknownComplexity).toBe(1);
    expect(r.tier[nodeOf(city, ROUTES)]).toBe(Tier.NotRated);
    expect(r.notRated).toBe(1);
    expect(r.rated + r.unknownHistory + r.unknownComplexity + r.notRated).toBe([...city.kind].filter((k) => k === NodeKind.Building).length);
    // The matrix holds every rated building once.
    expect(r.matrix.reduce((a, v) => a + v, 0)).toBe(r.rated);
    expect(r.matrix[3 * 5 + 4]).toBe(1);
    expect(r.matrix[2 * 5 + 4]).toBe(1);
    // Emphasis grows with the tier; a building whose other value lies above the tier reaches further into it.
    expect(r.emphasis[nodeOf(city, SERVICE)]).toBeGreaterThan(r.emphasis[nodeOf(city, RATES)]!);
    expect(r.emphasis[nodeOf(city, SERVICE)]).toBeGreaterThanOrEqual(3 / 5);
    expect(r.emphasis[nodeOf(city, SERVICE)]).toBeLessThan(4 / 5);
    expect(r.emphasis[nodeOf(city, LINE)]).toBe(0);
  });

  it("ranks by tier, then value × changes; groups and legend agree", () => {
    const { city } = buildCity(shop());
    const churn = churnFor(city, { [SERVICE]: 30, [RATES]: 60, [CONTROLLER]: 10, [PROGRAM]: 40, [TESTS]: 26 });
    const r = rateHotspots(city, churn)!;
    const ranking = hotspotRanking(city, churn, r);
    expect(ranking.slice(0, 3).map((e) => e.node)).toEqual([nodeOf(city, SERVICE), nodeOf(city, RATES), nodeOf(city, TESTS)]);
    expect(ranking[0]!.score).toBe(37 * 30);
    expect(ranking[0]).toMatchObject({ tier: 3, value: 37, changes: 30, authors: 2, lastDay: 20_000, complexityTier: 3, changeTier: 4 });
    expect(hotspotRanking(city, churn, r, 2).map((e) => e.node)).toEqual(ranking.slice(0, 2).map((e) => e.node));
    expect(hotspotRanking(city, churn, r, 5, HOT_TIER).map((e) => e.node)).toEqual([nodeOf(city, SERVICE)]);
    expect(r.topNode).toBe(nodeOf(city, SERVICE));
    // Changed most often, whatever the complexity.
    expect(churnRanking(city, churn, r, 2).map((e) => e.node)).toEqual([nodeOf(city, RATES), nodeOf(city, PROGRAM)]);
    const g = hotspotGroups(city, churn, r);
    const land = 0;
    expect(g.rated[land]).toBe(r.rated);
    expect(g.max[land]).toBe(Math.max(37 * 30, 12 * 60, 15 * 10, 2 * 40, 11 * 26));
    expect(hottestHotspotGroups(city, g, NodeKind.District).map((d) => d.hot)).toEqual([1]);
    const legend = hotspotLegend(r);
    expect(legend.map((x) => x.label)).toEqual(["low", "moderate", "elevated", "high", "very high", "complexity not known", "generated, not rated"]);
    expect(legend.reduce((a, x) => a + x.count, 0)).toBe(r.rated + r.unknownHistory + r.unknownComplexity + r.notRated);
    expect(hotspotRangeText(r, 3)).toBe("complexity 25+ and 10+ changes");
    expect(hotspotRangeText(r, 0)).toBe("complexity < 5 or fewer than 2 changes");
  });

  it("finds a district full of hotspots", () => {
    const { city } = buildCity(shop());
    const churn = churnFor(city, { [SERVICE]: 30 });
    // Lines as the metric: InvoiceService has 412 lines (high) and 30 changes: a hotspot.
    const r = rateHotspots(city, churn, "lines")!;
    expect(r.metric).toBe("lines");
    expect(r.tier[nodeOf(city, SERVICE)]).toBe(3);
    expect(r.hot).toBe(1);
    const g = hotspotGroups(city, churn, r);
    const top = hottestHotspotGroups(city, g, NodeKind.District);
    expect(top).toHaveLength(1);
    expect(city.strings[city.idRef[top[0]!.node]!]).toMatch(/Shop\.Billing/);
    expect(top[0]!.maxNode).toBe(nodeOf(city, SERVICE));
  });

  it("chooses the metric: one of the hotspot metrics, else complexity, else lines", () => {
    const { city } = buildCity(shop());
    expect(hotspotMetricFor(city, "cognitive")).toBe("cognitive");
    expect(hotspotMetricFor(city, "fanIn")).toBe("complexity");
    expect(hotspotMetricFor(city, null)).toBe("complexity");
    const plain = shop();
    for (const t of plain.types) delete t.metrics.complexity;
    expect(hotspotMetricFor(buildCity(plain).city, null)).toBe("lines");
    expect(lensMetricOf("hotspots", "lines")).toBe("lines");
    expect(lensMetricOf("hotspots", "fanIn")).toBe("complexity");
    expect(lensMetricOf("hotspots", "layer")).toBe("complexity");
    // A metric the model lacks: every building not known by complexity, the history still counts.
    const r = rateHotspots(city, churnFor(city, { [SERVICE]: 30 }), "cognitive")!;
    expect(r.complexity.available).toBe(false);
    expect(r.rated).toBe(0);
  });
});

describe("words of the lens", () => {
  it("says the window, the counting and why there is no history", () => {
    const { city } = buildCity(shop());
    const i = info(city);
    expect(churnWindowText(i)).toBe("the 12 months before the last commit (a1b2c3d, 2026-11-27)");
    expect(churnWindowText({ ...i, oldest: "2026-11-18T10:00:00.000Z" })).toBe("the 9 days of history before the last commit (a1b2c3d, 2026-11-27)");
    expect(churnWindowText({ ...i, shallow: true })).toMatch(/a shallow clone/);
    expect(churnCountsText(i)).toBe(
      "120 commits counted; 2 sweeping commits not counted (the first commit, or 20 or more source files at once: an import, a formatting run, a renamed namespace); 1 commit that only moved files followed, not counted",
    );
    expect(churnCountsText({ ...i, limited: "time", commits: 4213 })).toMatch(/only the newest 4,213 commits read \(time limit\)$/);
    expect(churnThinText(i)).toBeNull();
    expect(churnThinText({ ...i, counted: 3 })).toBe("Little history: 3 counted commits; the change tiers say little yet.");
    expect(churnThinText({ ...i, counted: 0 })).toMatch(/^No commit in the window counts/);
    expect(churnStateText(i)).toBeNull();
    expect(churnStateText(churnState(city, "none", "no-repository").info)).toMatch(/not in a Git repository/);
    expect(churnStateText(churnState(city, "none", "no-git").info)).toMatch(/Git was not found/);
    expect(churnStateText(churnState(city, "pending").info)).toMatch(/^Reading the history/);
  });
});

describe("hotspots: test classes rated alike, production code ranked", () => {
  it("counts the hot tests and leaves them out of every ranking on request", () => {
    const { city } = buildCity(shop());
    const churn = churnFor(city, { [SERVICE]: 30, [RATES]: 60, [CONTROLLER]: 10, [PROGRAM]: 40, [TESTS]: 26 });
    const r = rateHotspots(city, churn)!;
    const isTest = (v: number) => (city.flags[v]! & Flag.Test) !== 0;
    let hotTests = 0;
    for (let v = 0; v < city.nodeCount; v++) if (isTest(v) && r.tier[v]! >= HOT_TIER && r.tier[v]! < Tier.None) hotTests++;
    expect(r.hotTests).toBe(hotTests);
    const all = hotspotRanking(city, churn, r);
    expect(all.some((e) => isTest(e.node))).toBe(true);
    const production = hotspotRanking(city, churn, r, Infinity, 0, { tests: false });
    expect(production.map((e) => e.node)).toEqual(all.filter((e) => !isTest(e.node)).map((e) => e.node));
    expect(churnRanking(city, churn, r, Infinity, { tests: false }).some((e) => isTest(e.node))).toBe(false);
    const groups = hotspotGroups(city, churn, r);
    for (const d of hottestHotspotGroups(city, groups, NodeKind.District, 5, { tests: false })) expect(city.strings[city.labelRef[d.node]!]).not.toMatch(/Tests/);
  });
});
