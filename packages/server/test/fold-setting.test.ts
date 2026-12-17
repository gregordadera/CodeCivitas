/**
 * Folding the pure data types of a land of modules (`fold-setting.ts`, `konzept/19`, B0e): folded while nobody chose,
 * the choice kept per solution, each state with a plan of its own, and nothing of it for a C# solution.
 */

import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { decodeCity, foldedTypes, type CityPackage, type Model, type ServerMessage, type ViewMessage } from "@codecivitas/core";
import { CodeCivitasServer, type ServerOptions } from "../src/app.js";
import { canFold, foldRequest, FoldSwitch } from "../src/fold-setting.js";
import { planKey, planPathFor } from "../src/plans.js";
import { settingsPathFor, SolutionSettings } from "../src/settings.js";
import { makeModel } from "../../core/test/model-builder.js";
import { FakeView } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

const tsShop = JSON.parse(readFileSync(new URL("../../core/test/fixtures/ts-shop/shop.model.json", import.meta.url), "utf8")) as Model;
const csharp = makeModel([{ name: "App" }, { name: "Lib" }], [
  { project: "App", ns: "App", name: "Main", members: 8 },
  { project: "Lib", ns: "Lib", name: "IStore", kind: "interface", members: 3 },
  { project: "Lib", ns: "Lib", name: "Store", members: 5 },
], [["App|App.Main", "Lib|Lib.IStore", "use", 3]]);

async function serve(model: Model, options: Partial<ServerOptions> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "codecivitas-fold-"));
  const path = join(dir, "shop.model.json");
  const home = join(dir, "home");
  writeFileSync(path, JSON.stringify(model));
  const app = new CodeCivitasServer({ home, openBrowser: false, pollMs: 20, sources: false, chronicle: false, ...options });
  cleanup.push(() => app.close());
  const opened = await app.open(path);
  await app.citySettled();
  const v = await FakeView.connect(opened.url);
  cleanup.push(() => v.close());
  const first = await v.next("city", (m) => m.city.stage === "full");
  return { dir, path, home, app, v, city: decodeCity(first.city) };
}

let asked = 0;
/** Sends the choice; with `refused` waits for the error, else for the city of that state. */
async function choose(v: FakeView, fold: boolean, refused = false): Promise<ServerMessage | CityPackage> {
  const requestId = `f${++asked}`;
  const answer = refused
    ? v.next("error", (x) => x.requestId === requestId, 20_000)
    : v.next("city", (m) => m.city.stage === "full" && (decodeCity(m.city).folded !== undefined) === fold, 20_000).then((m) => decodeCity(m.city));
  v.send({ type: "fold", requestId, fold } as ViewMessage);
  return answer;
}

const buildings = (city: CityPackage) => {
  const out = new Map<string, string>();
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === 4) out.set(city.strings[city.idRef[i]!]!, Array.from(city.lot.subarray(i * 4, i * 4 + 4)).join(","));
  return out;
};

describe("which models can fold", () => {
  it("one of modules and data types can, a C# model cannot", () => {
    expect(canFold(tsShop)).toBe(true);
    expect(canFold(csharp)).toBe(false);
  });

  it("keeps the choice per solution, folded while nobody chose", () => {
    const home = mkdtempSync(join(tmpdir(), "codecivitas-fold-"));
    const folds = new FoldSwitch(home);
    expect(folds.foldsAt("x.model.json")).toBe(false);
    folds.note("x.model.json", tsShop, join(home, "x.model.json"));
    expect(folds.foldsAt("x.model.json")).toBe(true);
    expect(folds.planKey("x.model.json")).toBe(planKey("x.model.json", true));
    expect(folds.set("x.model.json", false)).toBe(true);
    expect(folds.set("x.model.json", false)).toBe(false);
    expect(folds.foldsAt("x.model.json")).toBe(false);
    expect(SolutionSettings.open(home, join(home, "x.model.json")).foldDataTypes).toBe(false);
    expect(JSON.parse(readFileSync(settingsPathFor(home, join(home, "x.model.json")), "utf8")).foldDataTypes).toBe(false);
    // A C# model never folds, whatever the setting.
    folds.note("c.model.json", csharp, join(home, "x.model.json"));
    expect(folds.foldsAt("c.model.json")).toBe(false);
    expect(folds.planKey("c.model.json")).toBe("c.model.json");
  });

  it("names the plan of the folded city beside the other", () => {
    const home = mkdtempSync(join(tmpdir(), "codecivitas-fold-"));
    const path = join(home, "a", "shop.model.json");
    expect(planPathFor(home, planKey(path, true))).toBe(planPathFor(home, path).replace(/\.plan\.json$/, ".folded.plan.json"));
  });

  it("refuses what is no choice, a choice with nothing shown and one for a city without data types", () => {
    const sent: ServerMessage[] = [];
    const folds = new FoldSwitch(mkdtempSync(join(tmpdir(), "codecivitas-fold-")));
    folds.note("c.model.json", csharp, "c");
    const host = (shown: string | null) => ({ shownPath: () => shown, folds, relayout: () => {}, publish: () => {} });
    foldRequest(host("c.model.json"), { requestId: "a", fold: "yes" }, (m) => void sent.push(m));
    foldRequest(host(null), { requestId: "b", fold: true }, (m) => void sent.push(m));
    foldRequest(host("c.model.json"), { requestId: "c", fold: true }, (m) => void sent.push(m));
    expect(sent.map((m) => (m as { code?: string }).code)).toEqual(["invalid", "no-model", "nothing"]);
  });
});

describe.each([
  ["in the main thread", { buildWorker: false, compareWorker: false } as Partial<ServerOptions>],
  ["in the model worker", { buildWorker: 0, compareWorker: 0 } as Partial<ServerOptions>],
])("the folded city in the server, laid out %s", (_, options) => {
  it("is folded at first, unfolds and folds again on request, each state on a plan of its own", async () => {
    const { v, home, path, city, app } = await serve(tsShop, options);
    expect(foldedTypes(city).map((f) => f.name).sort()).toEqual(["ButtonProps", "Shipment", "Status"]);
    const status = await v.next("model.status", (m) => m.status.state === "ready" && m.status.dataTypes !== undefined);
    expect(status.status.dataTypes).toEqual({ count: 3, folded: true });
    await app.plansWritten();
    expect(existsSync(planPathFor(home, planKey(path, true)))).toBe(true);
    expect(existsSync(planPathFor(home, path))).toBe(false);

    const open = (await choose(v, false)) as CityPackage;
    expect(buildings(open).size).toBe(12);
    await v.next("model.status", (m) => m.status.dataTypes?.folded === false);
    await app.citySettled();
    await app.plansWritten();
    expect(existsSync(planPathFor(home, path))).toBe(true);

    const foldedPlan = readFileSync(planPathFor(home, planKey(path, true)), "utf8");
    const openPlan = readFileSync(planPathFor(home, path), "utf8");

    const again = (await choose(v, true)) as CityPackage;
    // The folded city continues its own plan: every building where it stood.
    expect(buildings(again)).toEqual(buildings(city));
    await app.citySettled();
    await app.plansWritten();
    // The plan of the other state is neither written over nor set aside.
    expect(readFileSync(planPathFor(home, path), "utf8")).toBe(openPlan);
    expect(readFileSync(planPathFor(home, planKey(path, true)), "utf8")).toBe(foldedPlan);

    // And once more the other way: the unfolded city as it stood the first time.
    const twice = (await choose(v, false)) as CityPackage;
    expect(buildings(twice)).toEqual(buildings(open));
    await app.citySettled();
    await app.plansWritten();
    expect(readFileSync(planPathFor(home, planKey(path, true)), "utf8")).toBe(foldedPlan);
    expect(readFileSync(planPathFor(home, path), "utf8")).toBe(openPlan);
    // Two plan files and nothing else: no copy of a plan taken for an outdated one.
    expect(readdirSync(join(home, "plans")).sort()).toEqual([basename(planPathFor(home, path)), basename(planPathFor(home, planKey(path, true)))].sort());
  }, 60_000);

  it("leaves a C# solution as it was: no data types in the status, one plan", async () => {
    const { v, home, path, city, app } = await serve(csharp, options);
    expect(city.folded).toBeUndefined();
    const status = await v.next("model.status", (m) => m.status.state === "ready");
    expect(status.status.dataTypes).toBeUndefined();
    const answer = await choose(v, true, true);
    expect(answer).toMatchObject({ type: "error", code: "nothing" });
    await app.plansWritten();
    expect(existsSync(planPathFor(home, path))).toBe(true);
    expect(existsSync(planPathFor(home, planKey(path, true)))).toBe(false);
  }, 60_000);
});

describe("the details of a folded type", () => {
  it("count its own relations, not the users of the building it is folded into", async () => {
    const { app } = await serve(tsShop);
    const store = app.hub.modelStore!;
    const host = "t:@shop/web|src/orders/status";
    const folded = `${host}#Shipment`;
    expect(store.city.folded).toBeDefined();
    // The host is a building: who uses it, counted by building.
    expect(store.details(host).counts.dependents).toBeDefined();
    // The folded type has no building of its own: the users of the host are not its users.
    const counts = store.details(folded).counts;
    expect(counts.dependents).toBeUndefined();
  }, 60_000);
});
