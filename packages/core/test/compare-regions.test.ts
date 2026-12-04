import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkCity,
  compareModels,
  comparisonIndex,
  followPlan,
  projectId,
  typeId,
  type CityPlan,
  type Model,
} from "@codecivitas/core";
import { generateModel } from "../../sample/src/generator.js";
import { shuffled } from "./compare-mutations.js";
import { lotsById, makeModel, type ProjectSpec, type TypeSpec } from "./model-builder.js";

// Regions (solution folders) follow their projects: a renamed solution folder keeps its lot and
// its margin, as districts and cities do.

/** Every project in solution folder `from` or below it moves to `to`; nothing else changes. */
function renameFolder(model: Model, from: string, to: string): Model {
  const m = structuredClone(model);
  for (const p of m.projects) if (p.folder === from || p.folder?.startsWith(`${from}/`)) p.folder = to + p.folder.slice(from.length);
  return m;
}

/** Two types per project, so every city has a district and buildings. */
function solution(projects: ProjectSpec[]): Model {
  const types: TypeSpec[] = projects.flatMap((p, k) => [
    { project: p.name, ns: p.name, name: "Service", loc: 40 + k * 10 },
    { project: p.name, ns: p.name, name: "Options", loc: 20 + k * 5 },
  ]);
  return makeModel(projects, types);
}

const R = (folder: string) => `~r:${folder}`;

function followed(before: Model, after: Model) {
  const old = buildCity(before);
  const c = compareModels(before, after);
  const index = comparisonIndex(c);
  const plan = followPlan(old.plan, index);
  return { old, c, index, plan, now: buildCity(after, { plan }) };
}

/** The plan with the IDs of the old model taken to the new one by the comparison. */
const mapped = (plan: CityPlan, map: (id: string) => string): CityPlan => ({ ...plan, ids: plan.ids.map(map) });

describe("compareModels: regions follow their projects", () => {
  it("lets a renamed solution folder keep its region, lot and margin; the plan stays byte for byte but the IDs", () => {
    const model = generateModel({ types: 1500, seed: 3 });
    const after = renameFolder(model, "src", "code");
    const { old, c, index, plan, now } = followed(model, after);
    const src = model.projects.filter((p) => p.folder?.startsWith("src/")).length;
    expect(src).toBeGreaterThan(3);
    expect(c.regions!.find((r) => r.before === R("src"))).toEqual({ before: R("src"), after: R("code"), projects: src, counted: src });
    for (const r of c.regions!) expect(r.after).toBe(r.before.replace("~r:src", "~r:code"));
    expect(c.regions!.some((r) => r.before === R("tests"))).toBe(false);
    expect(index.groupAfterOf(R("src/Billing"))).toBe(R("code/Billing"));
    expect(index.groupAfterOf(R("src/Billing"), true)).toBe(R("code/Billing"));
    expect(index.groupAfterOf(R("tests"))).toBe(R("tests"));
    // Byte for byte the same plan, the IDs of the regions aside; margins included.
    expect(old.plan.margins!.length).toBeGreaterThan(0);
    const map = (id: string) => (id.startsWith("~r:") ? index.groupAfterOf(id) : id);
    expect(JSON.stringify(now.plan)).toBe(JSON.stringify(mapped(old.plan, map)));
    expect(plan.ids.filter((id) => id.startsWith("~r:src"))).toEqual([]);
    expect(now.report).toMatchObject({ placed: 0, moved: 0 });
    // Every node at the same place in the world.
    const before = lotsById(old.city);
    const lots = lotsById(now.city);
    for (const [id, lot] of before) expect(lots.get(map(id)), id).toBe(lot);
    expect(checkCity(now.city).filter((i) => i.level === "error")).toEqual([]);
  });

  it("lets a region below another follow on its own, even where its new name sorts elsewhere", () => {
    const model = generateModel({ types: 1500, seed: 3 });
    const folder = model.projects.find((p) => p.folder?.startsWith("src/") && p.folder !== "src/Analytics")!.folder!;
    const after = renameFolder(model, folder, "src/Aardvark");
    const { old, c, index, now } = followed(model, after);
    expect(c.regions).toEqual([{ before: R(folder), after: R("src/Aardvark"), projects: expect.any(Number), counted: expect.any(Number) }]);
    expect(index.groupAfterOf(R("src"))).toBe(R("src"));
    const map = (id: string) => index.groupAfterOf(id);
    const before = lotsById(old.city);
    const lots = lotsById(now.city);
    for (const [id, lot] of before) expect(lots.get(id.startsWith("~r:") ? map(id) : id), id).toBe(lot);
    // The margin stays with the region, wherever the region now stands in the plan.
    const margin = (p: CityPlan, id: string) => {
      const i = p.ids.indexOf(id);
      for (let k = 0; k < (p.margins ?? []).length; k += 2) if (p.margins![k] === i) return p.margins![k + 1];
      return 0;
    };
    for (const id of old.plan.ids) expect(margin(now.plan, id.startsWith("~r:") ? map(id) : id), id).toBe(margin(old.plan, id));
  });

  it("follows a project renamed together with its solution folder (the project is matched by its file)", () => {
    const before = solution([
      { name: "Shop.Billing", folder: "src/Billing" },
      { name: "Shop.Billing.Api", folder: "src/Billing" },
      { name: "Shop.Tax", folder: "src/Tax" },
    ]);
    const after = structuredClone(before);
    const p = after.projects[0]!;
    // The file of the project stays: the comparison matches the project by it.
    Object.assign(p, { id: projectId("Shop.Invoicing"), name: "Shop.Invoicing" });
    for (const t of after.types.filter((t) => t.project === projectId("Shop.Billing"))) Object.assign(t, { project: p.id, id: typeId("Shop.Invoicing", t.qualifiedName) });
    for (const x of after.projects) if (x.folder === "src/Billing") x.folder = "src/Invoicing";
    const { old, c, now } = followed(before, after);
    expect(c.regions).toEqual([{ before: R("src/Billing"), after: R("src/Invoicing"), projects: 2, counted: 2 }]);
    const a = lotsById(old.city);
    const b = lotsById(now.city);
    expect(b.get(R("src/Invoicing"))).toBe(a.get(R("src/Billing")));
    expect(b.get(projectId("Shop.Invoicing"))).toBe(a.get(projectId("Shop.Billing")));
  });

  it("follows a merged chain of folders by its inner folder", () => {
    // `src` holds nothing but `src/Billing`: the hierarchy makes them one region, `~r:src/Billing`.
    const before = solution([
      { name: "Shop.Billing", folder: "src/Billing" },
      { name: "Shop.Billing.Api", folder: "src/Billing" },
      { name: "Shop.Tax", folder: "tax" },
    ]);
    const after = renameFolder(before, "src", "code");
    const { old, c, now } = followed(before, after);
    expect(old.plan.ids).toContain(R("src/Billing"));
    expect(old.plan.ids).not.toContain(R("src"));
    expect(c.regions!.map((r) => [r.before, r.after])).toEqual([
      [R("src"), R("code")],
      [R("src/Billing"), R("code/Billing")],
    ]);
    expect(lotsById(now.city).get(R("code/Billing"))).toBe(lotsById(old.city).get(R("src/Billing")));
  });

  it("lets a split region follow neither part", () => {
    const before = solution([
      { name: "A1", folder: "src/Billing" },
      { name: "A2", folder: "src/Billing" },
      { name: "B", folder: "src/Tax" },
    ]);
    const after = structuredClone(before);
    after.projects[0]!.folder = "src/Invoicing";
    after.projects[1]!.folder = "src/Ledger";
    const { c, index } = followed(before, after);
    expect(c.regions).toEqual([]);
    expect(index.groupAfterOf(R("src/Billing"))).toBe(R("src/Billing"));
  });

  it("gives two merged regions' place to the larger", () => {
    const before = solution([
      { name: "A1", folder: "src/Billing" },
      { name: "A2", folder: "src/Billing" },
      { name: "A3", folder: "src/Billing" },
      { name: "B1", folder: "src/Payments" },
      { name: "C", folder: "src/Tax" },
    ]);
    const after = structuredClone(before);
    for (const p of after.projects) if (p.folder === "src/Billing" || p.folder === "src/Payments") p.folder = "src/Money";
    const { old, c, now } = followed(before, after);
    expect(c.regions).toEqual([{ before: R("src/Billing"), after: R("src/Money"), projects: 3, counted: 3 }]);
    // It keeps its corner and grows by the city it took in.
    const corner = (lot: string | undefined) => lot!.split(",").slice(0, 2).join(",");
    expect(corner(lotsById(now.city).get(R("src/Money")))).toBe(corner(lotsById(old.city).get(R("src/Billing"))));
  });

  it("gives a new region under the old name of a renamed one nothing", () => {
    const before = solution([
      { name: "A1", folder: "src/Billing" },
      { name: "A2", folder: "src/Billing" },
      { name: "C", folder: "src/Tax" },
    ]);
    const after = renameFolder(before, "src/Billing", "src/Invoicing");
    const fresh = solution([{ name: "N", folder: "src/Billing" }]);
    after.projects.push(...fresh.projects);
    after.types.push(...fresh.types);
    const { old, c, now } = followed(before, after);
    expect(c.regions).toEqual([{ before: R("src/Billing"), after: R("src/Invoicing"), projects: 2, counted: 2 }]);
    const a = lotsById(old.city);
    const b = lotsById(now.city);
    expect(b.get(R("src/Invoicing"))).toBe(a.get(R("src/Billing")));
    expect(b.get(R("src/Billing"))).not.toBe(a.get(R("src/Billing")));
  });

  it("counts removed projects: the region follows only where most of its projects went", () => {
    const projects: ProjectSpec[] = [
      { name: "A1", folder: "src/Billing" },
      { name: "A2", folder: "src/Billing" },
      { name: "A3", folder: "src/Billing" },
      { name: "C", folder: "src/Tax" },
    ];
    const before = solution(projects);
    const drop = (m: Model, names: string[]) => {
      const gone = new Set(names.map(projectId));
      m.projects = m.projects.filter((p) => !gone.has(p.id));
      m.types = m.types.filter((t) => !gone.has(t.project));
      return m;
    };
    const one = compareModels(before, drop(renameFolder(before, "src/Billing", "src/Invoicing"), ["A3"]));
    expect(one.regions).toEqual([{ before: R("src/Billing"), after: R("src/Invoicing"), projects: 2, counted: 3 }]);
    const two = compareModels(before, drop(renameFolder(before, "src/Billing", "src/Invoicing"), ["A2", "A3"]));
    expect(two.regions).toEqual([]);
  });

  it("does not follow a project moved to the solution root, and reads both separators alike", () => {
    const before = solution([
      { name: "A1", folder: "src/Billing" },
      { name: "A2", folder: "src/Billing" },
      { name: "C", folder: "src/Tax" },
    ]);
    const root = structuredClone(before);
    for (const p of root.projects) if (p.folder === "src/Billing") p.folder = null;
    expect(compareModels(before, root).regions).toEqual([]);
    const slashes = structuredClone(before);
    for (const p of slashes.projects) p.folder = p.folder!.replace("/", "\\") + "\\";
    expect(compareModels(before, slashes).regions).toEqual([]);
  });

  it("changes nothing without a rename: no pairs, the plan passed in", () => {
    const model = generateModel({ types: 1500, seed: 3 });
    const old = buildCity(model);
    const c = compareModels(model, structuredClone(model));
    expect(c.regions).toEqual([]);
    expect(followPlan(old.plan, comparisonIndex(c))).toBe(old.plan);
    expect(JSON.stringify(buildCity(model, { plan: old.plan }).plan)).toBe(JSON.stringify(old.plan));
  });

  it("does not depend on the row order of the models", () => {
    const model = generateModel({ types: 800, seed: 5 });
    const after = renameFolder(model, "src", "code");
    const c = compareModels(model, after);
    expect(c.regions!.length).toBeGreaterThan(1);
    expect(JSON.stringify(compareModels(shuffled(model, 2), shuffled(after, 9)))).toBe(JSON.stringify(c));
  });
});
