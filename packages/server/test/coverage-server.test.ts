/**
 * Measured test coverage in the server: the coverage file found under the solution or named, its
 * age per source file, the message `coverage`, the facts of `details`, `look` and `codecivitas_open` with an `.xml`.
 */

import { mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  REPAIR_TOUR_NAME,
  type CoverageInfo,
  type Model,
  type ServerMessage,
  type TypeDetails,
} from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { findCoverageFiles } from "../src/coverage.js";
import { readViewScene } from "../src/hub.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const example = readFileSync(fileURLToPath(new URL("../../../packages/core/test/fixtures/shop.coverage.cobertura.xml", import.meta.url)), "utf8");
const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const ISSUE = "m:Shop.Core|Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

async function waitFor(test: () => boolean, timeoutMs = 10_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > until) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** The shop's coverage written by a run on this machine: the example with its source in the workspace. */
function writeCoverage(dir: string, at: string, when?: Date): string {
  const path = join(dir, at);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, example.replace("<source>/build/shop/</source>", `<source>${dir}${sep}</source>`));
  if (when) utimesSync(path, when, when);
  return path;
}

async function opened(options: { coverageAt?: string; maxBytes?: number; model?: (m: Model) => void } = {}) {
  const ws = shopWorkspace();
  options.model?.(ws.model);
  // The source file is older than the measurement.
  const old = new Date(Date.now() - 3_600_000);
  utimesSync(join(ws.dir, "src/Shop.Core/Billing/InvoiceService.cs"), old, old);
  const coverage = options.coverageAt === undefined ? writeCoverage(ws.dir, "tests/Shop.Core.Tests/TestResults/1b2c/coverage.cobertura.xml") : null;
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 50, coverage: { pollMs: 50, ...(options.maxBytes !== undefined ? { maxBytes: options.maxBytes } : {}) } });
  cleanup.push(() => app.close());
  mkdirSync(dirname(app.modelPathFor(ws.slnPath)), { recursive: true });
  writeFileSync(app.modelPathFor(ws.slnPath), JSON.stringify(ws.model));
  const r = await app.open(ws.slnPath);
  await waitFor(() => app.hub.modelStore !== null);
  const v = await FakeView.connect(r.url);
  cleanup.push(() => v.close());
  await v.next("city", (m) => m.city.stage === "full");
  return { ws, app, v, coverage };
}

const ready = (v: FakeView) => v.next("coverage", (m) => m.coverage?.state === "ready", 10_000).then((m) => m.coverage!);
const latest = (v: FakeView): CoverageInfo | null => {
  const all = v.messages.filter((m): m is ServerMessage & { type: "coverage" } => m.type === "coverage");
  return all.length > 0 ? all[all.length - 1]!.coverage : null;
};

describe("finding coverage files", () => {
  it("takes the newest file per test project, counts the older runs, and skips bin, obj and .git", async () => {
    const ws = shopWorkspace();
    const t = (min: number) => new Date(Date.now() - min * 60_000);
    writeCoverage(ws.dir, "tests/A.Tests/TestResults/old/coverage.cobertura.xml", t(60));
    const newest = writeCoverage(ws.dir, "tests/A.Tests/TestResults/new/coverage.cobertura.xml", t(5));
    const other = writeCoverage(ws.dir, "tests/B.Tests/coverage.opencover.xml", t(10));
    writeCoverage(ws.dir, "tests/B.Tests/bin/Debug/coverage.cobertura.xml", t(1));
    writeCoverage(ws.dir, ".git/coverage.cobertura.xml", t(1));
    const found = await findCoverageFiles(ws.dir);
    expect(found.files.map((f) => f.path)).toEqual([newest, other]);
    expect(found.older).toBe(1);
  });
});

describe("measured coverage in the server", () => {
  it("finds the coverage file under the solution and sends it laid onto the model", async () => {
    const { v, coverage } = await opened();
    const info = await ready(v);
    expect(info.files).toHaveLength(1);
    expect(info.files[0]).toMatchObject({ path: coverage, shown: "tests/Shop.Core.Tests/TestResults/1b2c/coverage.cobertura.xml", source: "found", format: "cobertura" });
    expect(info.byType![SERVICE]).toEqual([8, 12, 1, 2]);
    expect(info.mapping).toMatchObject({ lines: 28, mapped: 25, unmatchedFiles: 1, generatedFiles: 1 });
    expect(info.staleTypes).toEqual([]);
    expect(info.analyzedAt).toBeDefined();
  });

  it("gives the coverage of the type and of each member with details", async () => {
    const { v } = await opened();
    await ready(v);
    const m = (await v.request({ type: "details.request", requestId: "d1", id: SERVICE } as never)) as ServerMessage & { type: "details" };
    const d = m.details as TypeDetails;
    expect(d.coverage).toEqual([8, 12, 1, 2]);
    expect(d.members.find((x) => x.id === ISSUE)!.coverage).toEqual([4, 5, 1, 2]);
    expect(d.coverageStale).toBeUndefined();
  });

  it("marks the types of a source file saved after the measurement as possibly out of date", async () => {
    const { ws, v, app } = await opened();
    await ready(v);
    // Saved after the measurement: the sources tracker hears it, the coverage is not read again.
    const later = new Date(Date.now() + 60_000);
    writeFileSync(join(ws.dir, "src/Shop.Core/Billing/InvoiceService.cs"), "// changed\n");
    utimesSync(join(ws.dir, "src/Shop.Core/Billing/InvoiceService.cs"), later, later);
    await waitFor(() => (latest(v)?.staleTypes ?? []).includes(SERVICE));
    expect(latest(v)!.staleFiles).toBe(1);
    expect((await app.look()).text).toMatch(/Possibly out of date: 1 source file was saved after the measurement/);
  });

  it("reads the file again when it changes", async () => {
    const { v, coverage } = await opened();
    await ready(v);
    writeFileSync(coverage!, readFileSync(coverage!, "utf8").replace('<line number="92" hits="0"', '<line number="92" hits="5"'));
    await waitFor(() => latest(v)?.byType?.[SERVICE]?.[0] === 9);
  });

  it("says in look what it measured, its age and what it could not map", async () => {
    const { app, v } = await opened();
    await ready(v);
    app.hub.scene = { ...app.hub.scene, select: [SERVICE, "t:Shop.Core.Tests|Shop.Core.Tests.InvoiceServiceTests"] };
    const text = (await app.look()).text;
    expect(text).toMatch(/Coverage \(measured, beside the static test reach\): 44 % of 25 lines on 6 types, 3 of them at 0 % \(tests\/Shop\.Core\.Tests\/TestResults\/1b2c\/coverage\.cobertura\.xml, measured just now, analysis/);
    expect(text).toMatch(/Not mapped: 3 of 28 lines \(1 in 1 file the model does not have, e\.g\. …\/Shop\.Core\/Legacy\/OldPricing\.cs, 2 in generated files\)/);
    expect(text).toMatch(/codecivitas_open \{"path": "<file>\.cobertura\.xml"\}/);
    expect(text).toMatch(/InvoiceService: measured 67 % \(8 of 12 lines, 1 of 2 branches\)/);
    expect(text).toMatch(/InvoiceServiceTests: not in the coverage file \(not measured, which is not 0 %\)/);
  });

  it("says when there is no coverage file, and never runs the tests", async () => {
    const { app, v } = await opened({ coverageAt: "" });
    await v.next("coverage", (m) => m.coverage?.state === "none");
    expect(latest(v)!.reason).toBe("no-file");
    expect((await app.look()).text).toMatch(/Coverage: no coverage file under the solution \(CodeCivitas never runs tests/);
  });

  it("reads a file the agent names with codecivitas_open, and keeps it for the solution", async () => {
    const { ws, app, v } = await opened({ coverageAt: "" });
    await v.next("coverage", (m) => m.coverage?.state === "none");
    const named = writeCoverage(ws.dir, "out/ci-coverage.cobertura.xml");
    const r = await app.open(named);
    expect(r.note).toMatch(/^Coverage \(measured/);
    const info = await ready(v);
    expect(info.named).toBe(named);
    expect(info.files[0]!.source).toBe("named");
    const settings = JSON.parse(readFileSync(join(ws.home, "settings", readdirName(ws.home)), "utf8")) as { coverageFile?: string };
    expect(settings.coverageFile).toBe(named);
  });

  it("refuses a network path, a relative path and a file that is no .xml, before touching it", async () => {
    const { app, v } = await opened();
    await ready(v);
    await expect(app.open("\\\\203.0.113.7\\share\\coverage.cobertura.xml")).rejects.toThrow(/network path is never read/);
    const refused = (await v.request({ type: "coverage.use", requestId: "c1", path: "coverage.cobertura.xml" } as never)) as ServerMessage & { type: "error" };
    expect(refused).toMatchObject({ code: "coverage-refused", message: "Not read: give the absolute path of the file." });
    const txt = (await v.request({ type: "coverage.use", requestId: "c2", path: "C:\\notes\\coverage.txt" } as never)) as ServerMessage & { type: "error" };
    expect(txt.code).toBe("coverage-refused");
    // Nothing changed: the file found is still read.
    expect(latest(v)!.state).toBe("ready");
  });

  it("says why a named file cannot be used: not a coverage report, too large", async () => {
    const { ws, v } = await opened({ maxBytes: 4000 });
    await v.next("coverage", (m) => m.coverage?.state === "failed" && m.coverage.reason === "too-large");
    const project = join(ws.dir, "Shop.csproj.xml");
    writeFileSync(project, '<Project Sdk="Microsoft.NET.Sdk"></Project>');
    v.send({ type: "coverage.use", path: project });
    const failed = await v.next("coverage", (m) => m.coverage?.state === "failed" && m.coverage.reason === "not-coverage");
    expect(failed.coverage!.message).toBe("Shop.csproj.xml is no Cobertura or OpenCover report");
    // Back to looking under the solution.
    v.send({ type: "coverage.use", path: null });
    await v.next("coverage", (m) => m.coverage?.state === "failed" && m.coverage.reason === "too-large" && m.coverage.named === undefined);
  });
});

describe("the view coverage by show", () => {
  it("keeps the view a window reports, and drops one it does not know", () => {
    expect(readViewScene({ lens: "health", healthView: "coverage" })!.healthView).toBe("coverage");
    expect(readViewScene({ lens: "health", healthView: "tests" })).not.toHaveProperty("healthView");
  });

  it("passes healthView to the window, says what the view shows, and look names the view", async () => {
    const { app, v } = await opened();
    await ready(v);
    const shown = await app.show({ lens: "health", healthView: "coverage" });
    expect(shown.confirmed).toBe(true);
    const scene = v.messages.filter((m): m is ServerMessage & { type: "scene" } => m.type === "scene" && m.origin === "llm").at(-1)!;
    expect(scene.scene).toMatchObject({ lens: "health", healthView: "coverage" });
    expect(shown.text).toMatch(/Sight coverage\. Coverage \(measured, beside the static test reach\): 44 % of 25 lines/);
    expect(app.hub.scene.healthView).toBe("coverage");
    expect((await app.look()).text).toMatch(/Lens: health, sight coverage\./);
    // The view alone, with the lens kept: said as well.
    const refactor = await app.show({ healthView: "refactor" });
    expect(refactor.text).toMatch(/Sight refactor list\. /);
    // In another lens it is kept for the lens health, and said.
    const other = await app.show({ lens: "overview", healthView: "coverage" });
    expect(other.text).toMatch(/The sight coverage shows once the lens is health\./);
    expect(app.hub.scene.healthView).toBe("coverage");
  });

  it("names the view the window chooses by itself when none was asked for", async () => {
    const { app, v } = await opened();
    await ready(v);
    // The shop has no compiler run and no refactor list: the coverage file alone shows its view.
    const shown = await app.show({ lens: "health" });
    expect(shown.text).toMatch(/Sight coverage\./);
    expect((await app.look()).text).toMatch(/Lens: health, sight coverage\./);
  });
});

/** The shop with a refactor list of its three methods. */
const withRefactorList = (m: Model) => {
  m.analyses = {
    ...m.analyses,
    refactorPriority: {
      version: 1,
      items: [
        { member: ISSUE, complexity: 9, testState: "indirect", depth: 1 },
        { member: "m:Shop.Core|Shop.Billing.InvoiceService.Export(System.IO.Stream)", complexity: 6, testState: "none" },
        { member: "m:Shop.Web|Shop.Web.Controllers.InvoiceController.Post(Shop.Billing.Invoice)", complexity: 5, testState: "none" },
      ],
    },
  } as Model["analyses"];
};

describe("the built-in tour where to repair first", () => {
  it("is listed, weighs the measured coverage, and plays for the agent and the window", async () => {
    const { app, v } = await opened({ model: withRefactorList });
    await ready(v);
    const tours = await v.next("tours", (m) => (m.builtins ?? []).some((b) => b.name === REPAIR_TOUR_NAME));
    expect(tours.builtins![0]).toMatchObject({ name: REPAIR_TOUR_NAME, title: "Where to repair first?", origin: "generated", stations: 5 });
    // Its German title beside it, as for a saved tour.
    expect(tours.builtins![0]!.titles).toEqual([{ lang: "de", title: "Wo zuerst sanieren?" }]);
    expect((await app.look()).text).toMatch(/Built-in tours, made from the analysis when they start \(codecivitas_tour do "start" with name\): builtin:repair-first "Where to repair first\?" \(5 stations\)/);
    const started = await app.tour({ do: "start", name: REPAIR_TOUR_NAME });
    expect(started.ok).toBe(true);
    expect(started.text).toMatch(/Tour "Where to repair first\?" started with 5 of 5 stations/);
    const info = (await v.next("tour", (m) => m.tour?.title === "Where to repair first?")).tour!;
    expect(info.origin).toBe("generated");
    expect(info.stations[0]!.text).toMatch(/Coverage is measured: `tests\/Shop\.Core\.Tests\/TestResults\/1b2c\/coverage\.cobertura\.xml`, measured just now/);
    const scene = await v.next("scene", (m) => m.origin === "tour");
    expect(scene.scene).toMatchObject({ lens: "health", healthView: "coverage" });
    // The window starts it by its name, as a saved one.
    v.send({ type: "tour.control", action: "start", file: REPAIR_TOUR_NAME });
    await v.next("tour", (m) => m.tour?.title === "Where to repair first?" && m.tour.index === 0 && m.tour.id !== info.id);
  });

  it("says it rests on the static test reach without a coverage file", async () => {
    const { app, v } = await opened({ coverageAt: "", model: withRefactorList });
    await v.next("coverage", (m) => m.coverage?.state === "none");
    const started = await app.tour({ do: "start", name: REPAIR_TOUR_NAME });
    expect(started.ok).toBe(true);
    const info = (await v.next("tour", (m) => m.tour?.title === "Where to repair first?")).tour!;
    expect(info.stations[0]!.text).toMatch(/There is no measured coverage \(no coverage file under the solution\): how well a method is tested rests on the static test reach/);
  });

  it("is not listed without a refactor list, and says why when asked for", async () => {
    const { app, v } = await opened();
    await ready(v);
    const r = await app.tour({ do: "start", name: REPAIR_TOUR_NAME });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/needs the refactor list of the analysis/);
    expect((await app.look()).text).not.toMatch(/Built-in tours/);
  });
});

function readdirName(home: string): string {
  // The one settings file of the solution.
  return readdirSync(join(home, "settings")).find((f) => f.endsWith(".json"))!;
}
