/**
 * `layoutModel`: the layout of `buildCity` without the analysis of use and the data of the lenses,
 * for cities nobody looks at (the layout after the steps of a proposal). Trap: a layout that drifts from `buildCity`
 * would put the ghosts of proposals somewhere else than the next analysis puts the buildings, so plan, lots and report
 * must be the same, with and without a plan and a zoning, and the package must carry no lens data.
 */
import { describe, expect, it } from "vitest";
import { buildCity, layoutModel, type Model } from "../src/index.js";
import { generateModel } from "../../sample/src/generator.js";
import { makeModel } from "./model-builder.js";

describe("the name of the land", () => {
  it("is that of the solution filter the model was made through, else of the solution", () => {
    const model = makeModel([{ name: "Web" }], [{ project: "Web", ns: "Web", name: "Startup" }], [], "C:/shop/Shop.sln");
    const land = (m: Model) => {
      const city = buildCity(m).city;
      return city.strings[city.labelRef[0]!];
    };
    expect(land(model)).toBe("Shop");
    expect(land({ ...model, source: { ...model.source, filter: "C:/shop/Shop.Web.slnf" } })).toBe("Shop.Web");
  });
});

describe("the layout of a model without the lens data", () => {
  it("gives the plan, lots and report of buildCity", () => {
    for (const [types, seed] of [[300, 1], [1200, 4], [2500, 9]] as const) {
      const model: Model = generateModel({ types, seed });
      const first = buildCity(model);
      for (const plan of [undefined, first.plan]) {
        const full = buildCity(model, plan ? { plan } : {});
        const bare = layoutModel(model, plan ? { plan } : {});
        expect(bare.plan).toEqual(full.plan);
        expect(bare.report).toEqual(full.report);
        expect(Array.from(bare.city.lot)).toEqual(Array.from(full.city.lot));
        expect(Array.from(bare.city.idRef).map((r) => bare.city.strings[r])).toEqual(Array.from(full.city.idRef).map((r) => full.city.strings[r]));
        expect(Array.from(bare.city.parent)).toEqual(Array.from(full.city.parent));
        // Nothing of the lenses: no relations of the lenses Impact and Architecture.
        expect(bare.city.relations).toBeUndefined();
        expect(full.city.relations).toBeDefined();
      }
    }
  });
});
