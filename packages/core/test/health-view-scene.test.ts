import { describe, expect, it } from "vitest";
import {
  EMPTY_SCENE,
  HEALTH_VIEWS,
  mergeScene,
  readTourScene,
  stationScene,
  stationSceneFromView,
} from "../src/index.js";
import { readJson, validators } from "./helpers.js";

const { scene } = validators();

describe("the view of the lens Health in the scene", () => {
  it("merges without null: kept when the lens changes or the field is absent, replaced by another view", () => {
    const a = mergeScene(EMPTY_SCENE, { lens: "health", healthView: "coverage" });
    expect(a.healthView).toBe("coverage");
    expect(mergeScene(a, { lens: "overview" }).healthView).toBe("coverage");
    expect(mergeScene(a, { healthView: "refactor" }).healthView).toBe("refactor");
    // A scene without the field merges as before.
    expect(mergeScene(EMPTY_SCENE, { lens: "health" })).not.toHaveProperty("healthView");
  });

  it("is in the schema with its views and no null", () => {
    expect(scene({ lens: "health", healthView: "coverage" })).toBe(true);
    expect(scene({ healthView: null })).toBe(false);
    expect(scene({ healthView: "tests" })).toBe(false);
    const schema = readJson<{ properties: { healthView: { enum: string[]; oneOf?: unknown } } }>("schema/scene-0.1.schema.json");
    expect(schema.properties.healthView.enum).toEqual([...HEALTH_VIEWS]);
    expect(schema.properties.healthView.oneOf).toBeUndefined();
  });

  it("is read from a tour station and played by it; a station without one keeps the window's view", () => {
    const problems: string[] = [];
    expect(readTourScene({ lens: "health", healthView: "coverage" }, problems)).toEqual({ lens: "health", healthView: "coverage" });
    expect(readTourScene({ lens: "health", healthView: "lint" }, problems)).toEqual({ lens: "health" });
    expect(problems).toEqual(['scene.healthView "lint" is unknown; views: compiler, refactor, coverage, findings.']);
    expect(stationScene({ scene: { lens: "health", healthView: "coverage" }, text: "t" }).healthView).toBe("coverage");
    expect(stationScene({ scene: { lens: "health" }, text: "t" })).not.toHaveProperty("healthView");
  });

  it("goes into a station made from the view only in the lens Health", () => {
    const view = { ...EMPTY_SCENE, select: ["A"], healthView: "coverage" as const };
    expect(stationSceneFromView({ ...view, lens: "health" }).healthView).toBe("coverage");
    expect(stationSceneFromView({ ...view, lens: "overview" })).not.toHaveProperty("healthView");
  });
});
