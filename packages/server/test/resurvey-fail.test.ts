/**
 * A resurvey that does not reach the window: its layout fails, or another model is opened while it keeps the plan.
 * The window that asked hears why, the plan file stays as it was, no half backup is left, and the status no longer
 * says that one runs.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildCity, type CityPlan, type Model, type ServerMessage } from "@codecivitas/core";
import { generateModel, PRESETS } from "@codecivitas/sample";
import { CodeCivitasServer } from "../src/app.js";
import { planPathFor, writePlan } from "../src/plans.js";
import { backupPathsFor } from "../src/resurvey.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

function sample(seed = 3): Model {
  const model = generateModel({ ...PRESETS.S, types: 120, seed });
  for (const p of model.projects) delete p.folder;
  return model;
}

/** A plan of an older layout: the cities in one column, without ways, so a fresh layout moves buildings. */
function olderPlan(model: Model): CityPlan {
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
  delete plan.ways;
  delete plan.gates;
  delete plan.passes;
  return buildCity(model, { plan }).plan;
}

async function serve() {
  const dir = mkdtempSync(join(tmpdir(), "codecivitas-resurvey-fail-"));
  const model = sample();
  const path = join(dir, "app.model.json");
  const home = join(dir, "home");
  writeFileSync(path, JSON.stringify(model));
  mkdirSync(join(home, "plans"), { recursive: true });
  const planFile = planPathFor(home, path);
  writePlan(planFile, olderPlan(model));
  const log: string[] = [];
  // The watch polls rarely: the test decides when the model file is read again.
  const app = new CodeCivitasServer({ home, openBrowser: false, pollMs: 60_000, sources: false, chronicle: false, buildWorker: false, log: (l) => log.push(l) });
  cleanup.push(() => app.close());
  await app.open(path);
  await app.citySettled();
  const replies: ServerMessage[] = [];
  return { dir, path, planFile, app, log, replies, reply: (m: ServerMessage) => replies.push(m) };
}

describe("a resurvey that does not reach the window", () => {
  it("ends when its layout fails: the window hears why, the plan and the backup stay as before", async () => {
    const s = await serve();
    const planBefore = readFileSync(s.planFile, "utf8");
    expect(s.app.hub.status.state).toBe("ready");
    // The model file changed and cannot be read: the layout of the resurvey reads it anew and fails.
    writeFileSync(s.path, "{ not a model");
    const refused = await s.app.resurvey("r1", s.reply);
    expect(refused).toBeNull();
    expect(s.replies).toHaveLength(1);
    expect(s.replies[0]).toMatchObject({ type: "error", requestId: "r1", code: "failed" });
    expect((s.replies[0] as { message: string }).message).toMatch(/^The city could not be laid out: /);
    expect(s.log.some((l) => l.startsWith("the resurvey failed: The city could not be laid out"))).toBe(true);
    // Nothing of it stays: the plan file, no backup (nor its half), no resurvey said to run.
    expect(readFileSync(s.planFile, "utf8")).toBe(planBefore);
    expect(existsSync(`${backupPathsFor(s.planFile).plan}.pending`)).toBe(false);
    expect(existsSync(backupPathsFor(s.planFile).plan)).toBe(false);
    expect(s.app.hub.status.resurvey?.running).toBeUndefined();
    // Asked again, it is refused for the state of the city (the error status), not as a resurvey that still runs.
    const again = await s.app.resurvey("r2", s.reply);
    expect(again).toEqual({ code: "busy", text: "The city is still being built or laid out; try again in a moment." });
  });

  it("ends when another model is opened while it keeps the plan", async () => {
    const s = await serve();
    const planBefore = readFileSync(s.planFile, "utf8");
    const other = join(s.dir, "other.model.json");
    writeFileSync(other, JSON.stringify(sample(5)));
    // The resurvey copies the plan as its backup (a file operation); the other model comes before that ends.
    const running = s.app.resurvey("r1", s.reply);
    expect(s.app.hub.status.resurvey?.running).toBe("resurvey");
    await s.app.open(other);
    expect(await running).toBeNull();
    expect(s.replies).toEqual([{ type: "error", requestId: "r1", code: "failed", message: "Another model is shown now." }]);
    expect(s.log).toContain("the resurvey failed: Another model is shown now.");
    expect(readFileSync(s.planFile, "utf8")).toBe(planBefore);
    expect(existsSync(`${backupPathsFor(s.planFile).plan}.pending`)).toBe(false);
    expect(s.app.hub.status.resurvey?.running).toBeUndefined();
  });
});
