// The lenses Effects and Wiring and the sights of Security in the scene: the sights are metrics,
// so an older view shows the lens's default for one it does not know, as for any metric of another lens.
import { describe, expect, it } from "vitest";
import {
  EFFECT_METRICS,
  HEALTH_VIEWS,
  LENS_METRICS,
  LENSES,
  lensMetricOf,
  METRIC_LENSES,
  metricsOfLens,
  SECURITY_METRICS,
  WIRING_METRICS,
} from "../src/index.js";
import { readJson } from "./helpers.js";

describe("the lenses of AICB 0.5.530.215 in the scene", () => {
  it("are lenses with their sights as metrics, each lens with its default", () => {
    expect(LENSES.slice(-2)).toEqual(["effects", "wiring"]);
    expect(lensMetricOf("effects", undefined)).toBe("effects");
    expect(lensMetricOf("effects", "logging")).toBe("logging");
    expect(lensMetricOf("effects", "layer")).toBe("effects");
    expect(lensMetricOf("wiring", "container")).toBe("container");
    expect(lensMetricOf("wiring", "logging")).toBe("made");
    expect(lensMetricOf("security", "routes")).toBe("routes");
    expect(lensMetricOf("security", null)).toBe("entrances");
    expect(lensMetricOf("overview", "routes")).toBeNull();
    expect(metricsOfLens("wiring")).toEqual(WIRING_METRICS);
    expect(metricsOfLens("path")).toEqual([]);
    expect(METRIC_LENSES).toEqual(["complexity", "layers", "hotspots", "security", "effects", "wiring"]);
    for (const m of [...EFFECT_METRICS, ...WIRING_METRICS, ...SECURITY_METRICS]) expect(LENS_METRICS).toContain(m);
    expect(HEALTH_VIEWS).toContain("findings");
  });

  it("are in the schema of the scene (its metrics are checked by schema.test.ts)", () => {
    const schema = readJson<{ properties: { lens: { enum: string[] } } }>("schema/scene-0.1.schema.json");
    expect([...schema.properties.lens.enum].sort()).toEqual([...LENSES].sort());
  });
});
