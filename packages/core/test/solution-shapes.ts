/**
 * Small models with shapes that real solutions have and the small examples did not, for the tests of core and of
 * `look`: a layer that spans projects at different depths, test classes that outgrow production code, a program in
 * top-level statements with markup.
 */

import type { Model, Origin } from "../src/index.js";
import { makeModel, tid, type TypeSpec } from "./model-builder.js";

const layerOf = (m: Model, ref: string, value: string, source: Origin = "fact") => (m.types.find((t) => t.id === tid(ref))!.layer = { value, source });

/**
 * Domain lives in a leaf project (three types) and in a project on top (one type), Presentation in the middle: by the
 * mean rank of its projects Domain sits below Presentation, though the top project depends on the middle one.
 */
export function spread(): Model {
  const m = makeModel(
    [{ name: "Mid" }, { name: "Front" }, { name: "Top" }, { name: "Front.Tests", isTest: true }],
    [
      { project: "Mid", ns: "Mid", name: "Rule" },
      { project: "Mid", ns: "Mid", name: "Price" },
      { project: "Mid", ns: "Mid", name: "Order" },
      { project: "Front", ns: "Front", name: "Page" },
      { project: "Front", ns: "Front.Model", name: "Entity" },
      { project: "Front", ns: "Front.Shared", name: "Helper" },
      { project: "Front", ns: "Front.Shared", name: "Form" },
      { project: "Front", ns: "Front.Ui", name: "Widget" },
      { project: "Top", ns: "Top", name: "Job" },
      { project: "Front.Tests", ns: "Front.Tests", name: "PageTests" },
    ],
    [
      ["Front|Front.Page", "Mid|Mid.Rule", "use", 5],
      ["Front|Front.Page", "Mid|Mid.Price", "use", 5],
      // Along the project reference Top → Front: no breach, though the legend puts Domain below Presentation.
      ["Top|Top.Job", "Front|Front.Page", "call", 4],
      // Inside one project, between two namespaces with certain layers: a breach.
      ["Front|Front.Model.Entity", "Front|Front.Page", "use", 2],
      // Inside one namespace with derived layers: not sure, counted apart.
      ["Front|Front.Shared.Helper", "Front|Front.Shared.Form", "use", 3],
      // Two names of one layer: no direction either way.
      ["Front|Front.Ui.Widget", "Front|Front.Page", "use", 1],
      ["Front|Front.Page", "Front|Front.Ui.Widget", "use", 1],
      ["Front.Tests|Front.Tests.PageTests", "Front|Front.Page", "use", 1],
    ],
  );
  for (const t of ["Mid|Mid.Rule", "Mid|Mid.Price", "Mid|Mid.Order", "Top|Top.Job", "Front|Front.Model.Entity"]) layerOf(m, t, "Domain");
  layerOf(m, "Front|Front.Page", "Presentation");
  layerOf(m, "Front|Front.Ui.Widget", "UI");
  layerOf(m, "Front|Front.Shared.Helper", "Domain", "inferred");
  layerOf(m, "Front|Front.Shared.Form", "Presentation", "inferred");
  // The provider gives a test a layer too; a test belongs to no layer all the same.
  layerOf(m, "Front.Tests|Front.Tests.PageTests", "Application");
  return m;
}

/** Production code and a test class that holds many tests: summed, the test class is the most complex type. */
export function withBigTests(): Model {
  const types: TypeSpec[] = [
    { project: "App", ns: "App.Billing", name: "Ledger" },
    { project: "App", ns: "App.Billing", name: "Invoice" },
    { project: "App", ns: "App.Tax", name: "Rates" },
    { project: "App", ns: "App.Tax", name: "Zone" },
    { project: "App.Tests", ns: "App.Tests", name: "LedgerTests" },
    { project: "App.Tests", ns: "App.Tests", name: "RatesTests" },
  ];
  const m = makeModel([{ name: "App" }, { name: "App.Tests", isTest: true }], types);
  const complexity: Record<string, number> = { Ledger: 40, Invoice: 30, Rates: 30, Zone: 2, LedgerTests: 90, RatesTests: 60 };
  for (const t of m.types) t.metrics.complexity = complexity[t.name]!;
  return m;
}

/** A program in top-level statements: the analysis counts one entry point no type carries. */
export function topLevel(): Model {
  const m = makeModel(
    [{ name: "App" }, { name: "App.Tests", isTest: true }],
    [
      { project: "App", ns: "App", name: "CompositionRoot" },
      { project: "App", ns: "App", name: "Calculator" },
      { project: "App", ns: "App", name: "Color" },
      { project: "App", ns: "App", name: "Unused" },
      { project: "App", ns: "App.Views", name: "MainWindow" },
      { project: "App", ns: "App.Views", name: "BoolToVisibility" },
      { project: "App.Tests", ns: "App.Tests", name: "CalculatorTests" },
    ],
    [
      ["App|App.CompositionRoot", "App|App.Calculator", "call", 2],
      ["App|App.Calculator", "App|App.Color", "use", 1],
      ["App|App.Views.MainWindow", "App|App.Views.BoolToVisibility", "use", 1],
      ["App.Tests|App.Tests.CalculatorTests", "App|App.Calculator", "call", 1],
    ],
  );
  m.analyses = { usage: { version: 1, roots: { entryPoint: 1, markup: 2 }, notJudged: [] } };
  const usage = (ref: string, u: Model["types"][number]["usage"]) => (m.types.find((t) => t.id === tid(ref))!.usage = u);
  // A type without `usage` is used.
  usage("App|App.Unused", { state: "unused", confidence: "likely", depth: 0 });
  usage("App|App.Views.MainWindow", { state: "root", root: "markup" });
  usage("App|App.Views.BoolToVisibility", { state: "root", root: "markup" });
  // The class of a markup file has its code behind it; the converter is a plain class the markup names.
  m.types.find((t) => t.name === "MainWindow")!.files = [{ path: "App/Views/MainWindow.xaml.cs", start: 1, end: 30 }];
  return m;
}
