import { describe, expect, it } from "vitest";
import { checkCity, decodeCity, encodeCity, Flag, NodeKind, type Model } from "@codecivitas/core";
import { generateModel, PRESETS } from "../src/generator.js";
import { naiveCity } from "../src/naive-city.js";
import { readJson } from "../../core/test/helpers.js";

function siblingOverlaps(city: ReturnType<typeof naiveCity>): number {
  const byParent = new Map<number, number[]>();
  for (let i = 1; i < city.nodeCount; i++) {
    const list = byParent.get(city.parent[i]!) ?? [];
    list.push(i);
    byParent.set(city.parent[i]!, list);
  }
  let overlaps = 0;
  for (const list of byParent.values()) {
    for (let a = 0; a < list.length; a++) {
      for (let b = a + 1; b < list.length; b++) {
        const i = list[a]! * 4;
        const j = list[b]! * 4;
        const l = city.lot;
        if (l[i]! < l[j]! + l[j + 2]! && l[j]! < l[i]! + l[i + 2]! && l[i + 1]! < l[j + 1]! + l[j + 3]! && l[j + 1]! < l[i + 1]! + l[i + 3]!) overlaps++;
      }
    }
  }
  return overlaps;
}

const count = (kinds: Uint8Array, k: number) => kinds.reduce((n, v) => n + (v === k ? 1 : 0), 0);

describe("naiveCity", () => {
  it("lays out the shop example as a valid package", () => {
    const model = readJson<Model>("schema/examples/shop.model.json");
    const city = naiveCity(model);
    expect(checkCity(city)).toEqual([]);
    expect(count(city.kind, NodeKind.Building)).toBe(model.types.length);
    expect(count(city.kind, NodeKind.City)).toBe(model.projects.length);
    const reports = city.strings.indexOf("p:Shop.Reports");
    const i = [...city.idRef].indexOf(reports);
    expect(city.flags[i]! & Flag.NotAnalyzed).toBeTruthy();
  });

  for (const preset of ["S", "M"] as const) {
    it(`lays out preset ${preset} without overlaps outside parents`, () => {
      const model = generateModel({ ...PRESETS[preset], members: false });
      const city = naiveCity(model);
      expect(checkCity(city)).toEqual([]);
      if (preset === "S") expect(siblingOverlaps(city)).toBe(0);
      expect(count(city.kind, NodeKind.Building)).toBe(model.types.length);
      expect(city.bounds.maxHeight).toBeLessThanOrEqual(60);
      expect(checkCity(decodeCity(JSON.parse(JSON.stringify(encodeCity(city)))))).toEqual([]);
    });
  }

  it("is deterministic", () => {
    const model = generateModel(PRESETS.tiny);
    expect(JSON.stringify(encodeCity(naiveCity(model)))).toBe(JSON.stringify(encodeCity(naiveCity(model))));
  });
});
