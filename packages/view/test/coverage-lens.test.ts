// Measured test coverage in the lens Health: the view Coverage over the shop example and its
// coverage file, the card line apart from static reach, the floors, the refactor list's column, both languages.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  mapCoverage,
  parseCoverage,
  type CityPackage,
  type CodeFacts,
  type CoverageInfo,
  type CoverageTuple,
  type Model,
  type TypeDetails,
} from "@codecivitas/core";
import { codeFactsOf } from "../../server/src/code-facts.js";
import { notMeasuredOf } from "../../server/src/coverage.js";
import { setLocale } from "../src/i18n/i18n.js";
import { factLensAvailable, type FactInput } from "../src/app/fact-lens.js";
import {
  healthCard,
  healthChoices,
  healthKey,
  healthLegend,
  healthList,
  healthMissing,
  healthViewOf,
  paintHealth,
} from "../src/app/health-lens.js";
import {
  COVERAGE_COLORS,
  COVERAGE_NOT_MEASURED,
  coverageCardLine,
  coverageDot,
  coverageFloor,
  coverageHover,
  refactorCoverageCell,
} from "../src/app/coverage-lens.js";
import { factFloorClass } from "../src/app/floor-facts.js";
import { CodeFactsSource } from "../src/app/code-facts.js";
import { NodeState } from "../src/render/types.js";

const shop = () => JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;
const xml = () => readFileSync(new URL("../../../packages/core/test/fixtures/shop.coverage.cobertura.xml", import.meta.url), "utf8");

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const CONTROLLER = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";
const INVOICE = "t:Shop.Core|Shop.Billing.Invoice";
const TESTS = "t:Shop.Core.Tests|Shop.Core.Tests.InvoiceServiceTests";
const ISSUE = "m:Shop.Core|Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)";

/** The coverage as the server sends it, with the model's types not in the file (one added that has code). */
function infoOf(model: Model, extra: Partial<CoverageInfo> = {}): CoverageInfo {
  const map = mapCoverage(parseCoverage(xml()), model);
  const tuple = (c: { covered: number; lines: number; branchesCovered: number; branches: number }): CoverageTuple => [c.covered, c.lines, c.branchesCovered, c.branches];
  return {
    state: "ready",
    files: [{ path: "/work/shop/tests/TestResults/a/coverage.cobertura.xml", shown: "tests/TestResults/a/coverage.cobertura.xml", source: "found", format: "cobertura", measuredAt: new Date(Date.now() - 2 * 3_600_000).toISOString(), size: 9000 }],
    analyzedAt: new Date(Date.now() - 24 * 3_600_000).toISOString(),
    totals: map.totals,
    mapping: map.mapping,
    byType: Object.fromEntries(Object.entries(map.byType).map(([id, c]) => [id, tuple(c)])),
    staleTypes: [],
    staleFiles: 0,
    notMeasured: notMeasuredOf(model, map),
    members: Object.fromEntries(Object.entries(map.byMember).map(([id, c]) => [id, tuple(c)])),
    ...extra,
  };
}

let shown: CityPackage | null = null;
function inputOf(model: Model, coverage: CoverageInfo | null, facts: CodeFacts | null = codeFactsOf(model)): FactInput & { city: CityPackage } {
  const city = buildCity(model).city;
  shown = city;
  const byId = new Map<string, number>();
  for (let i = 0; i < city.kind.length; i++) byId.set(city.strings[city.idRef[i]!]!, i);
  return { city, facts, state: facts ? "ready" : "none", indexOf: (id) => byId.get(id), coverage, coverageKnown: true };
}
const tint = (paint: ReturnType<typeof paintHealth>, i: number) => (paint.colors && paint.palette && shown && paint.colors[i] !== shown.color[i] ? paint.palette[paint.colors[i]!] : undefined);

/** A model with a type of code the coverage file does not have (an assembly no test loaded). */
function withUnmeasured(): Model {
  const model = shop();
  model.types.push({ ...model.types[2]!, id: "t:Shop.Core|Shop.Billing.Refunds", name: "Refunds", qualifiedName: "Shop.Billing.Refunds", files: [{ path: "src/Shop.Core/Billing/Refunds.cs", start: 3, end: 30 }], metrics: { loc: 25, members: 2, methods: 2 } });
  return model;
}

describe("the view Coverage of the lens Health", () => {
  it("draws measured shares in bands, 'not measured' hatched apart from 0 %, tests and code without lines dimmed", () => {
    setLocale("en");
    const model = withUnmeasured();
    const input = inputOf(model, infoOf(model));
    const paint = paintHealth(input, "coverage");
    const at = (id: string) => input.indexOf(id)!;
    expect(paint.daylight).toBe("dusk");
    expect(tint(paint, at(CONTROLLER))).toBe(COVERAGE_COLORS[0]); // measured 0 %
    expect(tint(paint, at(SERVICE))).toBe(COVERAGE_COLORS[2]); // 67 %
    expect(tint(paint, at(INVOICE))).toBe(COVERAGE_COLORS[3]); // 100 %
    expect(tint(paint, at("t:Shop.Core|Shop.Billing.Refunds"))).toBe(COVERAGE_NOT_MEASURED);
    expect(paint.states![at("t:Shop.Core|Shop.Billing.Refunds")]! & NodeState.Hatched).toBeTruthy();
    expect(paint.states![at(CONTROLLER)]! & NodeState.Hatched).toBe(0);
    expect(paint.states![at(TESTS)]! & NodeState.Dimmed).toBeTruthy();
    // The largest buildings at 0 % carry "0 %".
    expect(paint.labels!.map((l) => l.node)).toContain(at(CONTROLLER));
  });

  it("dots the buildings of a file saved after the measurement, and says so", () => {
    setLocale("en");
    const model = shop();
    const input = inputOf(model, infoOf(model, { staleTypes: [SERVICE], staleFiles: 1 }));
    const paint = paintHealth(input, "coverage");
    expect(paint.states![input.indexOf(SERVICE)!]! & NodeState.Dotted).toBeTruthy();
    expect(healthLegend(input, "coverage").map((x) => x.line)).toContain("possibly out of date");
    expect(healthKey(input, "coverage").notes.join(" ")).toMatch(/1 source file was saved after the measurement/);
    expect(coverageHover(input, input.indexOf(SERVICE)!)).toBe("67 % measured, possibly out of date");
  });

  it("tells no coverage file, a failed one and an older server apart from 'measured 0 %'", () => {
    setLocale("en");
    const model = shop();
    const none = inputOf(model, { state: "none", reason: "no-file", files: [] });
    expect(healthMissing(none, "coverage")).toMatch(/No coverage file under the solution. CodeCivitas never runs the tests/);
    expect(paintHealth(none, "coverage").daylight).not.toBe("dusk");
    expect(healthLegend(none, "coverage")[0]!.line).toBe("no coverage file");
    const failed = inputOf(model, { state: "failed", reason: "not-coverage", message: "x.xml is no Cobertura or OpenCover report", files: [] });
    expect(healthMissing(failed, "coverage")).toBe("The coverage file could not be used: x.xml is no Cobertura or OpenCover report.");
    const older = { ...inputOf(model, null), coverageKnown: false };
    expect(healthMissing(older, "coverage")).toMatch(/older than the window/);
  });

  it("shows the lens Health with a coverage file alone, and its view by default then", () => {
    const model = shop();
    const facts = codeFactsOf(model);
    expect(factLensAvailable("health", facts)).toBe(false);
    expect(factLensAvailable("health", facts, infoOf(model))).toBe(true);
    expect(healthViewOf(facts, null, infoOf(model))).toBe("coverage");
    expect(healthViewOf(facts, null, null)).toBe("compiler");
  });

  it("says in the key what was measured, its age, and what could not be mapped", () => {
    setLocale("en");
    const model = shop();
    const key = healthKey(inputOf(model, infoOf(model)), "coverage");
    expect(key.title).toBe("Measured coverage · 44 % of 25 lines");
    const notes = key.notes.join("\n");
    expect(notes).toMatch(/from tests\/TestResults\/a\/coverage\.cobertura\.xml, written 2 h ago; the analysis was made 24 h ago/);
    expect(notes).toMatch(/Mapped 25 of 28 lines of the file \(89 %\)/);
    expect(notes).toMatch(/Not mapped: 1 line in 1 file the model does not have, e\.g\. …\/Shop\.Core\/Legacy\/OldPricing\.cs; 2 lines in generated files\./);
  });

  it("lists the buildings lowest first, and the card says measured apart from static reach", () => {
    setLocale("en");
    const model = withUnmeasured();
    const input = inputOf(model, infoOf(model));
    const list = healthList(input, "coverage")!;
    expect(list.rows[0]!.shown!.measured).toBe("0 %");
    expect(list.tabs!.map((t) => t.id)).toEqual(["health:compiler", "health:refactor", "health:coverage", "health:findings"]);
    expect(healthCard(input, input.indexOf(SERVICE)!, "coverage")).toEqual(["Measured coverage: 67 % (8 of 12 lines, 1 of 2 branches)"]);
    expect(coverageCardLine(input.coverage, "t:Shop.Core|Shop.Billing.Refunds", false)).toEqual(["Measured coverage: not in the coverage file (not measured, which is not 0 %)."]);
    expect(coverageCardLine(input.coverage, TESTS, true)).toBeNull();
    expect(coverageCardLine(null, SERVICE, false)).toBeNull();
    // The dot beside the line: the band's colour (8 of 12 lines here), none without a measurement.
    expect(coverageDot(input.coverage, SERVICE)).toBe(COVERAGE_COLORS[2]);
    expect(coverageDot(input.coverage, CONTROLLER)).toBe(COVERAGE_COLORS[0]);
    expect(coverageDot(input.coverage, "t:Shop.Core|Shop.Billing.Refunds")).toBeNull();
    expect(coverageDot(null, SERVICE)).toBeNull();
  });

  it("speaks German", () => {
    setLocale("de");
    const model = shop();
    const input = inputOf(model, infoOf(model));
    expect(healthCard(input, input.indexOf(SERVICE)!, "coverage")).toEqual(["Gemessene Abdeckung: 67 % (8 von 12 Zeilen, 1 von 2 Verzweigungen)"]);
    expect(healthChoices(input, "coverage").find((c) => c.view === "coverage")!.label).toBe("Abdeckung");
    expect(healthLegend(input, "coverage")[0]!.text).toBe("gemessen 0 %: keine Zeile lief (3)");
    setLocale("en");
  });
});

describe("floors and the refactor list", () => {
  it("colours the floors by the band of their measured lines; a floor without lines stays idle", () => {
    const details = { id: SERVICE, files: [], members: [{ id: ISSUE, coverage: [4, 5, 1, 2] as CoverageTuple }, { id: "m:x", coverage: undefined }] } as unknown as TypeDetails;
    const classOf = factFloorClass("coverage", details, null)!;
    expect(classOf({ id: ISSUE, facts: { coverage: [4, 5, 1, 2] } } as never)).toEqual({ color: COVERAGE_COLORS[3], rank: 1 });
    expect(classOf({ id: "m:x" } as never)).toBeNull();
    expect(coverageFloor([0, 3, 0, 0])).toEqual({ color: COVERAGE_COLORS[0], rank: 4 });
    expect(factFloorClass("coverage", { ...details, members: [] }, null)).toBeNull();
  });

  it("gives each row of the refactor list its measured coverage, or 'not measured'", () => {
    setLocale("en");
    const model = shop();
    const info = infoOf(model);
    expect(refactorCoverageCell(info, ISSUE)).toEqual({ value: 80, text: "80 % of 5 lines" });
    expect(refactorCoverageCell(info, "m:gone")).toEqual({ value: -1, text: "not measured" });
    expect(refactorCoverageCell(null, ISSUE)).toBeNull();
  });
});

describe("the coverage message in the window", () => {
  it("keeps the last coverage, asks with coverage.use and says a refusal", () => {
    const sent: unknown[] = [];
    const notes: unknown[] = [];
    let n = 0;
    const source = new CodeFactsSource((m) => sent.push(m), (p) => `${p}${++n}`, (note) => note && notes.push(note), () => () => {});
    expect(source.coverageKnown).toBe(false);
    source.useCoverage("C:\\x\\coverage.cobertura.xml");
    expect(sent.at(-1)).toEqual({ type: "coverage.use", requestId: "v1", path: "C:\\x\\coverage.cobertura.xml" });
    expect(source.coverageAsking).toBe(true);
    expect(source.receive({ type: "error", requestId: "v1", code: "coverage-refused", message: "Not read: a network path is never read." })).toBe(true);
    expect(notes).toEqual([{ kind: "coverageRefused", message: "Not read: a network path is never read." }]);
    source.useCoverage(null);
    expect(sent.at(-1)).toEqual({ type: "coverage.use", requestId: "v2", path: null });
    expect(source.receive({ type: "coverage", coverage: { state: "none", reason: "no-file", files: [] } })).toBe(true);
    expect(source.coverageKnown && source.coverage?.state === "none" && !source.coverageAsking).toBe(true);
  });
});

describe("drafts and a new analysis", () => {
  it("asks for the preview of unsaved layer and domain drafts again, not for written or discarded ones", () => {
    const sent: string[] = [];
    let n = 0;
    const source = new CodeFactsSource((m) => sent.push(m.type), (p) => `${p}${++n}`, () => {}, () => () => {});
    source.previewLayers([{ node: "p:A", layer: "Domain" }]);
    source.preview([{ node: "p:A", domain: "Orders" }]);
    sent.length = 0;
    source.cityChanged(true);
    expect(sent.filter((t) => t.endsWith(".preview")).sort()).toEqual(["domainRules.preview", "layerRules.preview"]);
    source.previewLayers([]);
    source.preview([]);
    sent.length = 0;
    source.cityChanged(true);
    expect(sent.filter((t) => t.endsWith(".preview"))).toEqual([]);
  });
});
