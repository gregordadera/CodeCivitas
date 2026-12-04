/**
 * `look` on the layer direction: with `auto` it names the missing direction only where
 * Infrastructure has relations to Application or Domain. At 0 such relations there is nothing to direct.
 */
import { describe, expect, it } from "vitest";
import { buildCity, layerUndirectedOf, type Model } from "@codecivitas/core";
import { layerStyleLine } from "../src/lens-look.js";
import { makeModel } from "../../core/test/model-builder.js";

function shop(infra: boolean): Model {
  const m = makeModel(
    [{ name: "App" }],
    [
      { project: "App", ns: "App.UseCases", name: "UseCase" },
      { project: "App", ns: "App.Model", name: "Entity" },
      { project: "App", ns: "App.Data", name: "Store" },
    ],
    [
      ["App|App.UseCases.UseCase", "App|App.Model.Entity", "use", 2],
      ...(infra ? ([["App|App.UseCases.UseCase", "App|App.Data.Store", "use", 2]] as [string, string, string, number][]) : []),
    ],
  );
  const layer = ["Application", "Domain", "Infrastructure"];
  m.types.forEach((t, i) => (t.layer = { value: layer[i]!, source: "fact" }));
  return m;
}

describe("layerStyleLine", () => {
  it("names the missing direction with relations between the layers", () => {
    const { city } = buildCity(shop(true));
    expect(layerStyleLine(city, "auto", null, layerUndirectedOf(city))).toMatch(/has no direction/);
  });

  it("says nothing with auto and no relation between Infrastructure and the inner layers", () => {
    const { city } = buildCity(shop(false));
    expect(layerUndirectedOf(city)).toBe(0);
    expect(layerStyleLine(city, "auto", null, 0)).toBeNull();
    expect(layerStyleLine(city, "clean", null, 0)).toMatch(/clean \(set by the user\)/);
  });
});
