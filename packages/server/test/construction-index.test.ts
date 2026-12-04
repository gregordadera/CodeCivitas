/**
 * The source index per model: a re-layout of the same model (a new city) reuses what the index
 * reads from the model alone, and must map every change exactly as an index built from scratch. Trap: two cities of
 * one plan are the same, so the second city is laid out with the plan of another layout, and the fresh index is built
 * on a copy of the model (nothing cached for it).
 */
import { describe, expect, it } from "vitest";
import { buildCity, type CityPackage, type Model } from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { mapConstruction, SourceIndex, type FileChange } from "../src/construction.js";

const nodeOf = (city: CityPackage) => {
  const m = new Map<string, number>();
  for (let i = 0; i < city.nodeCount; i++) m.set(city.strings[city.idRef[i]!]!, i);
  return m;
};

describe("the source index of a model laid out again", () => {
  it("maps changes, new files and folders as an index built from scratch", () => {
    const model: Model = generateModel({ types: 1500, seed: 3 });
    const first = buildCity(model);
    // Another city of the same model: the plan of a layout of a model without its last types, so lots differ.
    const fewer: Model = { ...model, types: model.types.slice(0, 1200), edges: model.edges.filter((e) => model.types.findIndex((t) => t.id === e.from) < 1200 && model.types.findIndex((t) => t.id === e.to) < 1200) };
    const second = buildCity(model, { plan: buildCity(fewer).plan });
    const reused = new SourceIndex(model, first.city, nodeOf(first.city));
    const again = new SourceIndex(model, second.city, nodeOf(second.city));
    expect(again.spans).toBe(reused.spans);
    const copy: Model = structuredClone(model);
    const fresh = new SourceIndex(copy, second.city, nodeOf(second.city));
    expect(fresh.spans).not.toBe(again.spans);

    const paths = [...fresh.paths.values()];
    const changes: FileChange[] = [
      ...paths.filter((_, i) => i % 37 === 0).map((path, i): FileChange => ({ path, change: i % 3 === 0 ? "deleted" : "modified", at: 1000 + i })),
      ...paths.filter((_, i) => i % 211 === 5).map((path, i): FileChange => ({ path: path.replace(/[^/]+$/, `New${i}.cs`), change: "added", at: 2000 + i })),
    ];
    const options = { since: "load" as const, baseline: 0, modelTime: 1500 };
    expect(mapConstruction(again, changes, options)).toEqual(mapConstruction(fresh, changes, options));
    for (let t = 0; t < model.types.length; t++) expect(again.buildingOf(t)).toBe(fresh.buildingOf(t));
    for (const p of paths.slice(0, 200)) {
      expect(again.placeOf(p.replace(/[^/]+$/, "X.cs"))).toBe(fresh.placeOf(p.replace(/[^/]+$/, "X.cs")));
      const folder = p.slice(0, p.lastIndexOf("/"));
      expect(again.holdsFolder(folder)).toBe(true);
      expect(again.pathsUnder(folder)).toEqual(fresh.pathsUnder(folder));
    }
    expect(again.holdsFolder("no/such/folder")).toBe(false);
  });
});
