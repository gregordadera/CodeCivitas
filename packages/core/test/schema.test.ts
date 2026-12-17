import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LENS_METRICS, LENSES } from "../src/index.js";
import { readJson, validators } from "./helpers.js";

const { model, scene, tour, proposal } = validators();
const examplesDir = fileURLToPath(new URL("../../../schema/examples/", import.meta.url));

describe("JSON Schema", () => {
  for (const file of readdirSync(examplesDir)) {
    it(`accepts example ${file}`, () => {
      const data = readJson(`schema/examples/${file}`);
      const validate = file.endsWith(".model.json") ? model : file.endsWith(".tour.json") ? tour : file.endsWith(".proposal.json") ? proposal : scene;
      const ok = validate(data);
      expect(validate.errors ?? []).toEqual([]);
      expect(ok).toBe(true);
    });
  }

  it("rejects reserved ID prefixes in models", () => {
    const data = readJson<any>("schema/examples/shop.model.json");
    data.projects[0].id = "~root";
    expect(model(data)).toBe(false);
  });

  it("accepts unknown edge kinds and unknown fields (forward compatibility)", () => {
    const data = readJson<any>("schema/examples/shop.model.json");
    data.edges[0].kind = "awaits";
    data.types[0].futureField = { x: 1 };
    expect(model(data)).toBe(true);
  });

  it("rejects unknown scene fields and coordinates", () => {
    expect(scene({ camera: { frame: [], position: [0, 0, 0] } })).toBe(false);
    expect(scene({ zoom: 3 })).toBe(false);
  });

  it("takes the metric of a lens, or null, and nothing else", () => {
    expect(scene({ lens: "complexity", metric: "fanOut" })).toBe(true);
    expect(scene({ lens: "layers", metric: "role" })).toBe(true);
    expect(scene({ metric: null })).toBe(true);
    expect(scene({ metric: "churn" })).toBe(false);
    const schema = readJson<{ properties: { lens: { enum: string[] }; metric: { oneOf: { enum?: string[] }[] } } }>("schema/scene-0.1.schema.json");
    expect(schema.properties.metric.oneOf[1]!.enum).toEqual([...LENS_METRICS]);
    expect([...schema.properties.lens.enum].sort()).toEqual([...LENSES].sort());
  });

  it("limits mark text length", () => {
    expect(scene({ marks: [{ at: "X", text: "a".repeat(201) }] })).toBe(false);
  });
});
