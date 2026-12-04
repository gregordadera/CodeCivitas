/**
 * The relations a layer direction decides about: type relations between Infrastructure and
 * Application or Domain, either way. Check III found the window asking for a direction at 0 such relations. The traps:
 * - The count is the same under every direction (it is what the direction decides, not what it found).
 * - A package laid out in a view (relation columns, no derived model) and the worker's slim package count the same.
 * - Tests and relations among other layers do not count.
 */
import { describe, expect, it } from "vitest";
import {
  architectureInput,
  architectureOf,
  architectureOfInput,
  buildCity,
  decodeCity,
  encodeCity,
  layerUndirectedOf,
  type Model,
} from "../src/index.js";
import { makeModel } from "./model-builder.js";

/** A page, a use case, an entity and a store; `infra` adds the relations of the store to and from the inner layers. */
function shop(infra: boolean): Model {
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
      ["App|App.UseCases.UseCase", "App|App.Model.Entity", "use", 2],
      // Presentation → Infrastructure has a usual direction: it does not count.
      ["App|App.Pages.Page", "App|App.Data.Store", "use", 1],
      ...(infra
        ? ([
            ["App|App.UseCases.UseCase", "App|App.Data.Store", "use", 2],
            ["App|App.Data.Store", "App|App.UseCases.UseCase", "use", 1],
            ["App|App.Data.Store", "App|App.Model.Entity", "use", 3],
          ] as [string, string, string, number][])
        : []),
    ],
  );
  const layer = ["Presentation", "Application", "Domain", "Infrastructure"];
  m.types.forEach((t, i) => (t.layer = { value: layer[i]!, source: "fact" }));
  return m;
}

describe("relations between Infrastructure and Application or Domain", () => {
  it("counts them either way, the same under every layer direction", () => {
    const { city } = buildCity(shop(true));
    expect(layerUndirectedOf(city)).toBe(3);
    for (const s of ["auto", "clean", "classic"] as const) expect(architectureOf(city, undefined, s)!.layerUndirected, s).toBe(3);
  });

  it("is 0 where Infrastructure has no relation to Application or Domain", () => {
    const { city } = buildCity(shop(false));
    expect(layerUndirectedOf(city)).toBe(0);
    expect(architectureOf(city)!.layerUndirected).toBe(0);
  });

  it("is 0 without Infrastructure, and null for building land", () => {
    const m = shop(true);
    m.types.forEach((t) => (t.layer = { value: "Domain", source: "fact" }));
    expect(layerUndirectedOf(buildCity(m).city)).toBe(0);
    expect(layerUndirectedOf(null)).toBeNull();
  });

  it("counts the same from the relation columns of a view and in the worker's slim package", () => {
    const { city } = buildCity(shop(true));
    const decoded = decodeCity(encodeCity(city));
    expect(layerUndirectedOf(decoded)).toBe(3);
    const fresh = buildCity(shop(true)).city;
    expect(architectureOfInput(architectureInput(fresh, "clean"))!.result.layerUndirected).toBe(3);
  });
});
