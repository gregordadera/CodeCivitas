/**
 * The layer direction of a solution: `auto` gives Infrastructure no direction to Application or
 * Domain, `clean` puts it outside, `classic` below. The other rules (tests, project references, two names of one layer)
 * hold in all three, and Presentation above Application above Domain too.
 */

import { describe, expect, it } from "vitest";
import {
  architectureInput,
  architectureKnown,
  architectureOf,
  architectureOfInput,
  buildCity,
  isLayerStyle,
  LAYER_STYLES,
  rememberArchitecture,
  styleBreach,
  LAYER_CANON,
  type CityPackage,
  type LayerStyle,
  type Model,
} from "../src/index.js";
import { makeModel } from "./model-builder.js";
import { spread } from "./solution-shapes.js";

/** One project: a use case and a store that use each other, an entity the store uses, a page on top. */
function oneProject(): Model {
  const m = makeModel(
    [{ name: "App" }],
    [
      { project: "App", ns: "App.Pages", name: "Page" },
      { project: "App", ns: "App.UseCases", name: "UseCase" },
      { project: "App", ns: "App.Model", name: "Entity" },
      { project: "App", ns: "App.Data", name: "Store" },
    ],
    [
      ["App|App.Pages.Page", "App|App.UseCases.UseCase", "use", 1],
      // Application → Infrastructure, twice.
      ["App|App.UseCases.UseCase", "App|App.Data.Store", "use", 2],
      // Infrastructure → Application and → Domain.
      ["App|App.Data.Store", "App|App.UseCases.UseCase", "use", 1],
      ["App|App.Data.Store", "App|App.Model.Entity", "use", 3],
      // Domain → Presentation: against the layers in every direction.
      ["App|App.Model.Entity", "App|App.Pages.Page", "use", 1],
    ],
  );
  const layer = ["Presentation", "Application", "Domain", "Infrastructure"];
  m.types.forEach((t, i) => (t.layer = { value: layer[i]!, source: "fact" }));
  return m;
}

const pairs = (city: CityPackage, style: LayerStyle) => {
  const r = architectureOf(city, undefined, style)!;
  const names = city.layerInfo!.layers;
  return r.layers.map((b) => `${names[b.from]!.value} → ${names[b.to]!.value} ${b.relations}`).sort();
};

describe("layer direction", () => {
  it("knows its three values", () => {
    expect(LAYER_STYLES).toEqual(["auto", "clean", "classic"]);
    expect(isLayerStyle("clean")).toBe(true);
    expect(isLayerStyle("Clean")).toBe(false);
    expect(isLayerStyle(undefined)).toBe(false);
    const canon = (v: string) => LAYER_CANON.findIndex((c) => c.value === v);
    expect(styleBreach("clean", canon("Domain"))).toBe(true);
    expect(styleBreach("clean", canon("Infrastructure"))).toBe(false);
    expect(styleBreach("classic", canon("Infrastructure"))).toBe(true);
    expect(styleBreach("classic", canon("Application"))).toBe(false);
    expect(styleBreach("auto", canon("Infrastructure"))).toBe(false);
  });

  it("judges Infrastructure against Application and Domain only with a direction set", () => {
    const { city } = buildCity(oneProject());
    expect(pairs(city, "auto")).toEqual(["Domain → Presentation 1"]);
    expect(pairs(city, "clean")).toEqual(["Application → Infrastructure 1", "Domain → Presentation 1"]);
    expect(pairs(city, "classic")).toEqual(["Domain → Presentation 1", "Infrastructure → Application 1", "Infrastructure → Domain 1"]);
    // auto says what it left without a direction: Infrastructure → Application and → Domain (upwards in the legend).
    expect(architectureOf(city)!.layerSkipped.undirected).toBe(2);
    expect(architectureOf(city, undefined, "clean")!.layerSkipped.undirected).toBe(0);
    expect(architectureOf(city, undefined, "clean")!.layerStyle).toBe("clean");
  });

  it("keeps auto as it was and each direction apart", () => {
    const { city } = buildCity(oneProject());
    const auto = architectureOf(city)!;
    expect(architectureOf(city, undefined, "auto")).toBe(auto);
    const clean = architectureOf(city, undefined, "clean")!;
    expect(clean).not.toBe(auto);
    expect(architectureOf(city, undefined, "clean")).toBe(clean);
    // The cycles do not depend on the direction.
    expect(clean.types.cycles.length).toBe(auto.types.cycles.length);
    // The options object of the window is the same.
    expect(architectureOf(city, undefined, { layerStyle: "clean" })).toBe(clean);
    expect(architectureOf(city, undefined, {})).toBe(auto);
    // An unknown value is auto.
    expect(architectureOf(city, undefined, "onion" as LayerStyle)).toBe(auto);
  });

  it("names the inverted order the direction implies, only where the dependencies order the layers", () => {
    // At equal rank the legend follows the usual order, which says nothing about the solution: no inversion.
    const one = buildCity(oneProject()).city;
    for (const s of LAYER_STYLES) expect(architectureOf(one, undefined, s)!.inversions, s).toEqual([]);
    // Two projects, the application referencing the infrastructure (layered): clean finds the order inverted.
    const m = makeModel(
      [{ name: "Shop.Application" }, { name: "Shop.Infrastructure" }],
      [
        { project: "Shop.Application", ns: "Shop.Application", name: "UseCase" },
        { project: "Shop.Infrastructure", ns: "Shop.Infrastructure", name: "Store" },
      ],
      [["Shop.Application|Shop.Application.UseCase", "Shop.Infrastructure|Shop.Infrastructure.Store", "use", 2]],
    );
    const { city } = buildCity(m);
    const names = city.layerInfo!.layers;
    const inv = (s: LayerStyle) => architectureOf(city, undefined, s)!.inversions.map((x) => `${names[x.lower]!.value} sits above ${names[x.upper]!.value}`);
    expect(inv("auto")).toEqual([]);
    expect(inv("classic")).toEqual([]);
    expect(inv("clean")).toEqual(["Application sits above Infrastructure"]);
    // The relation runs along the project reference: no breach in any direction.
    for (const s of LAYER_STYLES) {
      expect(architectureOf(city, undefined, s)!.layerTotals.relations, s).toBe(0);
      expect(architectureOf(city, undefined, s)!.layerSkipped.alongReference, s).toBe(s === "clean" ? 1 : 0);
    }
  });

  it("keeps the skipped and unsure relations in every direction", () => {
    const { city } = buildCity(spread());
    for (const s of LAYER_STYLES) {
      const r = architectureOf(city, undefined, s)!;
      expect(r.layerSkipped.alongReference, s).toBe(1);
      expect(r.layerSkipped.sameLayer, s).toBe(1);
      expect(r.layerUnsure.relations, s).toBe(1);
    }
  });

  it("computes elsewhere with the direction it is given, and remembers it per direction", () => {
    const { city } = buildCity(oneProject());
    expect(architectureInput(city)).not.toHaveProperty("layerStyle");
    const input = structuredClone(architectureInput(city, "classic"));
    expect(input.layerStyle).toBe("classic");
    const computed = architectureOfInput(input)!;
    expect(computed.result.layerStyle).toBe("classic");
    const fresh = buildCity(oneProject()).city;
    rememberArchitecture(fresh, computed);
    expect(architectureKnown(fresh, "classic")).toBe(true);
    expect(architectureKnown(fresh)).toBe(false);
    expect(architectureOf(fresh, undefined, "classic")).toBe(computed.result);
    expect(computed.result).toEqual(architectureOf(city, undefined, "classic"));
    // The auto findings computed elsewhere equal those of the main thread, field for field.
    expect(architectureOfInput(structuredClone(architectureInput(city)))!.result).toEqual(architectureOf(city));
  });
});
