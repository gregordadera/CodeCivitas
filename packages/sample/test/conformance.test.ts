import { describe, expect, it } from "vitest";
import { checkConformance, type Model } from "@codecivitas/core";
import { validators } from "../../core/test/helpers.js";
import { generateModel } from "../src/generator.js";

const { model: validateModel } = validators();

/** The generated models are the stand-in provider of the tests: they pass the same check a real provider must. */
describe("generated models pass the conformance check", () => {
  for (const [name, make] of [
    ["tiny with members", () => generateModel({ types: 40, members: true })],
    ["S with members, seed 3", () => generateModel({ types: 2_000, seed: 3, members: true })],
    // generateModel simulates usage and references unless told not to.
    ["S without usage and references", () => generateModel({ types: 2_000, seed: 5, members: true, usage: false, references: false })],
  ] as [string, () => Model][]) {
    it(name, { timeout: 60_000 }, () => {
      const model = make();
      expect(validateModel(model), JSON.stringify(validateModel.errors?.slice(0, 3))).toBe(true);
      const counts = { projects: model.projects.length, types: model.types.length, members: model.members?.length ?? 0, edges: model.edges.length };
      expect(checkConformance(model, { counts }).map((i) => `${i.level} ${i.code} ${i.at}`)).toEqual([]);
    });
  }
});
