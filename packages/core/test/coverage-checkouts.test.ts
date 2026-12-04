// The same source file under two report names (two checkouts) counts each line once; another file with the same end
// of the path is not thrown together with it.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  mapCoverage,
  mapCoverageSteps,
  mergeCoverage,
  mergeCoverageSteps,
  parseCoverage,
  type Model,
} from "../src/index.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const shop = () => JSON.parse(readFileSync(`${root}schema/examples/shop.model.json`, "utf8")) as Model;

const T = {
  service: "t:Shop.Core|Shop.Billing.InvoiceService",
  invoice: "t:Shop.Core|Shop.Billing.Invoice",
  rates: "t:Shop.Core|Shop.Tax.RateProvider<TRegion>",
};
const ISSUE = "m:Shop.Core|Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)";
const INVOICE = "src/Shop.Core/Billing/Invoice.cs";
const SERVICE = "src/Shop.Core/Billing/InvoiceService.cs";
const LINUX = "/home/runner/work/shop/shop/";
const WINDOWS = "D:\\a\\shop\\shop\\";

/** One class of a report with its lines as [number, hits]. */
const cls = (file: string, lines: [number, number][], name = "Shop.Billing.Invoice") =>
  `<class name="${name}" filename="${file}"><lines>${lines.map(([n, hits]) => `<line number="${n}" hits="${hits}"/>`).join("")}</lines></class>`;
const xml = (source: string, ...classes: string[]) =>
  parseCoverage(`<coverage>${source ? `<sources><source>${source}</source></sources>` : ""}<packages><package><classes>${classes.join("")}</classes></package></packages></coverage>`);
const linux = () => xml(LINUX, cls(INVOICE, [[5, 0], [6, 2], [7, 0]]));
const windows = () => xml(WINDOWS, cls(INVOICE.replace(/\//g, "\\"), [[5, 1], [6, 0], [8, 0]]));
const map = (...reports: ReturnType<typeof xml>[]) => mapCoverage(mergeCoverage(reports), shop(), { solutionDir: "C:\\src\\shop" });

describe("the same file from two checkouts", () => {
  it("merges two CI runners line by line: each line once, the most hits", () => {
    const m = map(linux(), windows());
    expect(m.byType[T.invoice]).toEqual({ covered: 2, lines: 4, branchesCovered: 0, branches: 0 });
    expect(m.totals).toMatchObject({ covered: 2, lines: 4 });
    expect(m.mapping).toMatchObject({ lines: 4, mapped: 4, bySuffix: 4, unmatchedFiles: 0, ambiguous: 0 });
    // The order of the reports does not matter.
    expect(map(windows(), linux()).byType).toEqual(m.byType);
  });

  it("merges a local run with a run elsewhere, and members with them", () => {
    const local = xml("C:\\src\\shop\\", cls(SERVICE, [[90, 3], [92, 0]], "Shop.Billing.InvoiceService"));
    const ci = xml(LINUX, cls(SERVICE, [[90, 0], [92, 1], [93, 0]], "Shop.Billing.InvoiceService"));
    const m = map(local, ci);
    expect(m.byType[T.service]).toMatchObject({ covered: 2, lines: 3 });
    expect(m.byMember[ISSUE]).toMatchObject({ covered: 2, lines: 3 });
    expect(m.mapping).toMatchObject({ lines: 3, mapped: 3, byPath: 3, bySuffix: 0 });
  });

  it("merges branches per line", () => {
    const branches = (source: string, covered: number) =>
      parseCoverage(`<coverage><sources><source>${source}</source></sources><packages><package><classes><class name="C" filename="${INVOICE}"><lines><line number="5" hits="1" branch="True" condition-coverage="50% (${covered}/4)"/></lines></class></classes></package></packages></coverage>`);
    expect(map(branches(LINUX, 1), branches(WINDOWS, 3)).byType[T.invoice]).toEqual({ covered: 1, lines: 1, branchesCovered: 3, branches: 4 });
  });

  it("merges a report already holding both checkouts", () => {
    const both = xml("", cls(`${LINUX}${INVOICE}`, [[5, 0], [6, 1]]), cls(`D:\\a\\shop\\shop\\${INVOICE}`, [[5, 1], [6, 0]]));
    expect(map(both).byType[T.invoice]).toMatchObject({ covered: 2, lines: 2 });
  });

  it("keeps apart a copy that lies inside the checkout", () => {
    const one = xml("", cls(`/ci/shop/${INVOICE}`, [[5, 0], [6, 0]]), cls(`/ci/shop/samples/old/${INVOICE}`, [[5, 9], [6, 9], [7, 9]]));
    const m = map(one);
    expect(m.byType[T.invoice]).toMatchObject({ covered: 0, lines: 2 });
    expect(m.mapping).toMatchObject({ lines: 5, mapped: 2, unmatchedFiles: 1, unmatchedLines: 3, ambiguous: 1 });
    expect(m.mapping.examples).toEqual(["…/Shop.Core/Billing/Invoice.cs"]);
    // Also when the copy comes from another report of the same machine.
    const across = map(xml("", cls(`/ci/shop/${INVOICE}`, [[5, 0]])), xml("", cls(`/ci/shop/samples/old/${INVOICE}`, [[5, 9]])));
    expect(across.byType[T.invoice]).toMatchObject({ covered: 0, lines: 1 });
  });

  it("keeps apart another file with a shorter common tail, also by its class name", () => {
    const one = xml("", cls(`/ci/shop/${INVOICE}`, [[5, 0]]), cls("/ci/tools/Billing/Invoice.cs", [[5, 9], [6, 9]]));
    const m = map(one);
    expect(m.byType[T.invoice]).toMatchObject({ covered: 0, lines: 1 });
    expect(m.mapping).toMatchObject({ byName: 0, unmatchedFiles: 1, unmatchedLines: 2, ambiguous: 1 });
    // From a second report that knows whole paths of the solution: the same.
    const second = xml("", cls(`/ci/shop/${SERVICE}`, [[90, 1]], "Shop.Billing.InvoiceService"), cls("/ci/tools/Billing/Invoice.cs", [[5, 9]]));
    const across = map(xml("", cls(`/ci/shop/${INVOICE}`, [[5, 0]])), second);
    expect(across.byType[T.invoice]).toMatchObject({ covered: 0, lines: 1 });
    expect(across.mapping.unmatchedFiles).toBe(1);
  });

  it("takes a shorter tail of a run that knows no whole path: another folder layout", () => {
    const docker = xml("", cls("/app/Shop.Core/Billing/Invoice.cs", [[5, 1], [6, 0]]));
    const m = map(linux(), docker);
    expect(m.byType[T.invoice]).toMatchObject({ covered: 2, lines: 3 });
    expect(m.mapping).toMatchObject({ unmatchedFiles: 0, ambiguous: 0 });
  });

  it("does not guess between two files of one run that both match only in part", () => {
    const one = xml("", cls("/ci/old/Billing/Invoice.cs", [[5, 1]]), cls("/ci/new/Billing/Invoice.cs", [[5, 1], [6, 1]]));
    const m = map(one);
    expect(m.byType[T.invoice]).toBeUndefined();
    expect(m.mapping).toMatchObject({ mapped: 0, unmatchedFiles: 2, unmatchedLines: 3, ambiguous: 2 });
  });

  it("merges two checkouts found by the class name alone", () => {
    const renamed = (source: string, hits: number) => xml(source, cls("gen/RatesPart.cs", [[10, hits], [11, 1 - hits]], "Shop.Tax.RateProvider`1"));
    const m = map(renamed(LINUX, 1), renamed(WINDOWS, 0));
    expect(m.byType[T.rates]).toMatchObject({ covered: 2, lines: 2 });
    expect(m.mapping).toMatchObject({ lines: 2, mapped: 2, byName: 2 });
    // A type without a span for that name: as a whole, still each line once.
    const whole = (source: string) => xml(source, cls("elsewhere/InvoiceService.Other.cs", [[5, 1]], "Shop.Billing.InvoiceService"));
    expect(map(whole(LINUX), whole(WINDOWS)).byType[T.service]).toMatchObject({ covered: 1, lines: 1 });
  });

  it("counts a file the model does not have once across checkouts, each line once", () => {
    // Before, each name counted as a file of its own and its lines twice.
    const STARTUP = "src/Shop.Web/Startup.cs";
    const GENERATED = "src/Shop.Web/obj/Debug/net8.0/Routes.g.cs";
    const run = (source: string, slash: (p: string) => string, hits: number) =>
      xml(source, cls(slash(INVOICE), [[5, hits]]), cls(slash(STARTUP), [[3, hits], [4, 0], [9 + hits, 1]], "Shop.Web.Startup"), cls(slash(GENERATED), [[1, 1]], "Shop.Web.Routes"));
    const m = map(run(LINUX, (p) => p, 1), run(WINDOWS, (p) => p.replace(/\//g, "\\"), 0));
    expect(m.mapping).toMatchObject({ lines: 1 + 4 + 1, mapped: 1, unmatchedFiles: 1, unmatchedLines: 4, generatedFiles: 1, generatedLines: 1, ambiguous: 0 });
    expect(m.mapping.examples).toEqual(["…/src/Shop.Web/Startup.cs"]);
    // A report already holding both checkouts: the same.
    const both = xml("", cls(`${LINUX}${INVOICE}`, [[5, 0]]), cls(`${LINUX}${STARTUP}`, [[3, 1]], "Shop.Web.Startup"), cls(`D:\\a\\shop\\shop\\${STARTUP}`, [[3, 0], [4, 0]], "Shop.Web.Startup"), cls(`D:\\a\\shop\\shop\\${INVOICE}`, [[5, 1]]));
    expect(map(both).mapping).toMatchObject({ unmatchedFiles: 1, unmatchedLines: 2 });
  });

  it("keeps apart files the model does not have at different places, and those of a run whose checkout is not known", () => {
    const one = xml(LINUX, cls(INVOICE, [[5, 1]]), cls("src/Shop.Web/Startup.cs", [[3, 1]], "Shop.Web.Startup"));
    const two = xml(WINDOWS, cls(INVOICE.replace(/\//g, "\\"), [[5, 1]]), cls("tools\\Startup.cs", [[3, 1]], "Shop.Web.Startup"));
    expect(map(one, two).mapping).toMatchObject({ unmatchedFiles: 2, unmatchedLines: 2 });
    // A run without any file of the model by its whole path: where its checkout begins is not known, nothing is merged.
    const docker = xml("", cls("/app/Shop.Web/Startup.cs", [[3, 1]], "Shop.Web.Startup"));
    expect(map(one, docker).mapping).toMatchObject({ unmatchedFiles: 2, unmatchedLines: 2 });
    // Once one of its files is a file of the model (here without the folder "src"), the run's checkout is known.
    const known = xml("", cls("/app/Shop.Core/Billing/Invoice.cs", [[5, 1]]), cls("/app/Shop.Web/Startup.cs", [[3, 1], [4, 1]], "Shop.Web.Startup"));
    expect(map(one, known).mapping).toMatchObject({ mapped: 1, unmatchedFiles: 1, unmatchedLines: 2 });
    // The copy inside the checkout stays one file of its own in every checkout, counted once.
    const copy = (source: string, slash: (p: string) => string) => xml(source, cls(slash(INVOICE), [[5, 1]]), cls(slash(`samples/old/${INVOICE}`), [[5, 9], [6, 9]]));
    expect(map(copy(LINUX, (p) => p), copy(WINDOWS, (p) => p.replace(/\//g, "\\"))).mapping).toMatchObject({ mapped: 1, unmatchedFiles: 1, unmatchedLines: 2, ambiguous: 1 });
  });

  it("does not change the reports it was given", () => {
    const a = linux();
    const b = windows();
    const lines = () => JSON.stringify([a, b].map((r) => [...r.files].map(([f, l]) => [f, [...l]])));
    const before = lines();
    mapCoverage(mergeCoverage([a, b]), shop());
    mapCoverage(a, shop());
    expect(lines()).toBe(before);
  });
});

describe("two checkouts of a large report in steps", () => {
  const types = 300;
  const count = 120;
  const model = {
    types: Array.from({ length: types }, (_, i) => ({ id: `t${i}`, name: `C${i}`, ns: "N", qualifiedName: `N.C${i}`, files: [{ path: `src/C${i}.cs`, start: 1, end: count + 2 }] })),
    members: [],
  } as unknown as Model;
  const report = (source: string, every: number) =>
    xml(source, ...Array.from({ length: types }, (_, i) => cls(`src/C${i}.cs`, Array.from({ length: count }, (_, l) => [l + 2, (l + i) % every === 0 ? 1 : 0] as [number, number]), `N.C${i}`)));

  it("yields while merging the two names of each file, and counts each line once", () => {
    const reports = [report(LINUX, 2), report(WINDOWS, 3)];
    let yields = 0;
    const steps = (function* () {
      return yield* mapCoverageSteps(yield* mergeCoverageSteps(reports), model);
    })();
    let r = steps.next();
    while (!r.done) {
      yields++;
      r = steps.next();
    }
    expect(r.value).toEqual(mapCoverage(mergeCoverage(reports), model));
    expect(r.value.totals.lines).toBe(types * count);
    expect(r.value.mapping.lines).toBe(types * count);
    // Two of three hits by 2 or by 3, of six lines four.
    expect(r.value.totals.covered).toBe((types * count * 4) / 6);
    expect(yields).toBeGreaterThan(15);
  });
});
