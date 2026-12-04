import { describe, expect, it } from "vitest";
import { buildCity, BUILDING_FORMS, isPublicService, NodeKind } from "@codecivitas/core";
import { generateModel, PRESETS } from "../src/generator.js";

describe("building forms of the sample city", () => {
  it("has every kind of building in preset S, the public services each rare", () => {
    const { city } = buildCity(generateModel({ ...PRESETS.S, members: false }));
    const counts = new Array<number>(BUILDING_FORMS.length).fill(0);
    let buildings = 0;
    for (let i = 0; i < city.nodeCount; i++) {
      if (city.kind[i] !== NodeKind.Building) continue;
      buildings++;
      counts[city.form![i]!]!++;
    }
    for (const info of BUILDING_FORMS) expect(counts[info.form], info.key).toBeGreaterThan(0);
    // Each public service stays a few percent of the types, so the city stays readable.
    for (const info of BUILDING_FORMS.filter((f) => isPublicService(f.form))) expect(counts[info.form]! / buildings, info.key).toBeLessThan(0.05);
  });
});
