/**
 * Plans that survive a moved or copied home: the plan of a model in the home's own `models/`
 * folder is named after the model's place inside the home, not after the absolute path of the home. Plans of the
 * earlier naming are taken over once, in the same home and in a home that was moved or copied, so no user's city is
 * laid out anew by the update. What counts:
 * - A strip of an older plan (which a fresh layout would never make) stays a strip after the update, after a move of
 *   the home, and in a copy of it.
 * - The backup of a resurvey moves with it (undo stays offered).
 * - Two solutions of the same name keep their own plans; a model outside the home keeps the naming it had.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildCity, type CityPlan, type Model } from "@codecivitas/core";
import { generateModel, PRESETS } from "@codecivitas/sample";
import { CodeCivitasServer } from "../src/app.js";
import { adoptLegacyPlan, findLegacyPlan, legacyPlanPathFor, planPathFor, readPlan, writePlan } from "../src/plans.js";
import { backupPathsFor, planHash } from "../src/resurvey.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

function sample(seed = 5): Model {
  const model = generateModel({ ...PRESETS.S, types: 160, seed });
  for (const p of model.projects) delete p.folder;
  return model;
}

/** The plan of a fresh layout with its cities in one column: what an older plan of a large city looks like. */
function stripPlan(model: Model): CityPlan {
  const plan = structuredClone(buildCity(model).plan);
  let z = 0;
  let width = 0;
  for (let i = 0; i < plan.ids.length; i++) {
    if (plan.parents[i] !== 0) continue;
    plan.rects[i * 4] = 0;
    plan.rects[i * 4 + 1] = z;
    z += plan.rects[i * 4 + 3]! + 80;
    width = Math.max(width, plan.rects[i * 4 + 2]!);
  }
  plan.rects[2] = width + 88;
  plan.rects[3] = z + 88;
  delete plan.margins;
  delete plan.rims;
  // An older plan has no ways either; the first layout on it lays them once and keeps them.
  delete plan.ways;
  delete plan.gates;
  delete plan.passes;
  return buildCity(model, { plan }).plan;
}

/** Where the cities stand: the rects of the plan's top level, by ID. */
function cities(plan: CityPlan): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < plan.ids.length; i++) if (plan.parents[i] === 0) out[plan.ids[i]!] = plan.rects.slice(i * 4, i * 4 + 4).join();
  return out;
}

/** A solution folder with a model in `<home>/models/`, named as the server names it for that solution. */
function solution(dir: string, name: string, seed = 5) {
  const model = sample(seed);
  const sln = join(dir, `${name}.sln`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(sln, "");
  model.source.solution = sln;
  return { model, sln };
}

async function openIn(home: string, sln: string, model: Model) {
  const log: string[] = [];
  const app = new CodeCivitasServer({ home, openBrowser: false, sources: false, chronicle: false, log: (l) => log.push(l) });
  cleanup.push(() => app.close());
  const path = app.modelPathFor(sln);
  mkdirSync(join(home, "models"), { recursive: true });
  writeFileSync(path, JSON.stringify(model));
  await app.open(path);
  await app.citySettled();
  return { app, path, log, plan: app.hub.modelStore!.plan };
}

async function close(app: CodeCivitasServer) {
  await app.close();
}

describe("plans of a model in the home", () => {
  it("names the plan after the model's place in the home, the same wherever the home lies", () => {
    const a = planPathFor("/x/home", "/x/home/models/Shop-0123456789.model.json");
    const b = planPathFor("/y/elsewhere/home2", "/y/elsewhere/home2/models/Shop-0123456789.model.json");
    expect(a.slice("/x/home".length)).toBe(b.slice("/y/elsewhere/home2".length));
    // A model elsewhere keeps the naming it always had: after its absolute path.
    expect(planPathFor("/x/home", "/work/shop.model.json")).toBe(legacyPlanPathFor("/x/home", "/work/shop.model.json"));
    expect(planPathFor("/x/home", "/x/home/other/shop.model.json")).toBe(legacyPlanPathFor("/x/home", "/x/home/other/shop.model.json"));
  });

  it("takes a plan of the earlier naming over in the same home: the city stays a strip", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-plans-"));
    const home = join(dir, "home");
    const { model, sln } = solution(join(dir, "src"), "Shop");
    const strip = stripPlan(model);
    const fresh = cities(buildCity(model).plan);
    expect(cities(strip)).not.toEqual(fresh);
    // As an older server wrote it: named after the absolute path of the model in this home.
    const probe = new CodeCivitasServer({ home, openBrowser: false, sources: false, chronicle: false });
    const path = probe.modelPathFor(sln);
    await probe.close();
    writePlan(legacyPlanPathFor(home, path), strip);
    const before = readFileSync(legacyPlanPathFor(home, path));
    const { app, plan, log } = await openIn(home, sln, model);
    expect(cities(plan)).toEqual(cities(strip));
    expect(existsSync(planPathFor(home, path))).toBe(true);
    expect(log.some((l) => /city plan taken over/.test(l))).toBe(true);
    // The old file stays as it was, for an older server on the same home.
    expect(readFileSync(legacyPlanPathFor(home, path)).equals(before)).toBe(true);
    await close(app);
  });

  it("keeps the city after the home was moved, and in a copy of it, with the backup of a resurvey", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-plans-"));
    const { model, sln } = solution(join(dir, "src"), "Shop");
    const strip = stripPlan(model);
    const first = join(dir, "first-home");
    const probe = new CodeCivitasServer({ home: first, openBrowser: false, sources: false, chronicle: false });
    const oldPath = probe.modelPathFor(sln);
    await probe.close();
    mkdirSync(join(first, "models"), { recursive: true });
    writeFileSync(oldPath, JSON.stringify(model));
    // An older server's plan and the backup of a resurvey it made, named after where the home stood then.
    const legacy = legacyPlanPathFor(first, oldPath);
    writePlan(legacy, strip);
    const backup = backupPathsFor(legacy);
    writeFileSync(backup.plan, JSON.stringify(buildCity(model).plan));
    const meta = { schema: "codecivitas.resurvey/0.1", after: planHash(readFileSync(legacy)), resurvey: { kind: "resurvey", at: "2026-11-27T10:00:00Z", moved: 3, buildings: 160, before: { width: 1, depth: 2 }, after: { width: 1, depth: 1 } } };
    writeFileSync(backup.meta, JSON.stringify(meta));

    // The home moves.
    const moved = join(dir, "moved", "home");
    mkdirSync(join(dir, "moved"), { recursive: true });
    renameSync(first, moved);
    const one = await openIn(moved, sln, model);
    expect(cities(one.plan)).toEqual(cities(strip));
    const today = planPathFor(moved, one.path);
    expect(existsSync(today)).toBe(true);
    expect(existsSync(backupPathsFor(today).plan)).toBe(true);
    expect(JSON.parse(readFileSync(backupPathsFor(today).meta, "utf8"))).toEqual(meta);
    // The plan file was copied byte for byte, so the backup still belongs to it: undo is offered.
    expect(one.app.hub.status.resurvey?.undo?.moved).toBe(3);
    await close(one.app);

    // A copy of the moved home: today's name already, nothing to take over.
    const copy = join(dir, "copy-home");
    cpSync(moved, copy, { recursive: true });
    const two = await openIn(copy, sln, model);
    expect(cities(two.plan)).toEqual(cities(strip));
    expect(two.log.some((l) => /taken over/.test(l))).toBe(false);
    await close(two.app);
  });

  it("does not hand one solution's plan to another of the same name", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-plans-"));
    const home = join(dir, "home");
    const a = solution(join(dir, "a"), "Shop", 5);
    const b = solution(join(dir, "b"), "Shop", 5);
    const probe = new CodeCivitasServer({ home, openBrowser: false, sources: false, chronicle: false });
    const pathA = probe.modelPathFor(a.sln);
    const pathB = probe.modelPathFor(b.sln);
    await probe.close();
    expect(pathA).not.toBe(pathB);
    // A's plan of the earlier naming, as if the home had stood elsewhere.
    const gone = join(dir, "gone-home");
    writePlan(join(home, "plans", basename(legacyPlanPathFor(gone, join(gone, "models", basename(pathA))))), stripPlan(a.model));
    expect(existsSync(legacyPlanPathFor(home, pathA))).toBe(false);
    expect(findLegacyPlan(home, pathA)).not.toBeNull();
    expect(findLegacyPlan(home, pathB)).toBeNull();
    const opened = await openIn(home, b.sln, b.model);
    expect(cities(opened.plan)).toEqual(cities(buildCity(b.model).plan));
    await close(opened.app);
  });

  it("takes the newest of several plans of the earlier naming, and never one that is not a plan", () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-plans-"));
    const home = join(dir, "home");
    const model = join(home, "models", "Shop-0123456789.model.json");
    const plans = join(home, "plans");
    mkdirSync(plans, { recursive: true });
    const plan = stripPlan(sample());
    const older = join(plans, "Shop-0123456789-aaaaaaaaaa.plan.json");
    const newer = join(plans, "Shop-0123456789-bbbbbbbbbb.plan.json");
    const broken = join(plans, "Shop-0123456789-cccccccccc.plan.json");
    writePlan(older, plan);
    writePlan(newer, { ...plan, rects: plan.rects.map((r) => r + 1) });
    writeFileSync(broken, "{");
    // Times of change: the broken one is the newest, the second plan newer than the first.
    const t = Date.now() / 1000;
    utimesSync(older, t - 100, t - 100);
    utimesSync(newer, t - 50, t - 50);
    utimesSync(broken, t, t);
    expect(findLegacyPlan(home, model)).toBe(newer);
    expect(adoptLegacyPlan(home, model)).toBe(newer);
    expect(readPlan(planPathFor(home, model))!.rects[0]).toBe(plan.rects[0]! + 1);
    // Taken over once: a plan of today's name is not replaced.
    expect(adoptLegacyPlan(home, model)).toBeNull();
  });
});
