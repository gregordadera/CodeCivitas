import { describe, expect, it } from "vitest";
import { EMPTY_SCENE, mergeScene, PATH_MODES, readTourScene, stationScene } from "../src/index.js";
import { readJson, validators } from "./helpers.js";

const { scene } = validators();

describe("the question of the lens Path in the scene", () => {
  it("merges like the metric: kept when the lens changes, null goes back to what the selection implies", () => {
    const a = mergeScene(EMPTY_SCENE, { lens: "path", select: ["A"], path: "onward" });
    expect(a.path).toBe("onward");
    const b = mergeScene(a, { lens: "impact" });
    expect(b.path).toBe("onward");
    const c = mergeScene(b, { path: null });
    expect("path" in c).toBe(false);
    // A scene without the field merges as before.
    expect(mergeScene(EMPTY_SCENE, { lens: "path" })).not.toHaveProperty("path");
  });

  it("is in the schema with its three questions, or null", () => {
    expect(scene({ lens: "path", select: ["A"], path: "onward" })).toBe(true);
    expect(scene({ path: null })).toBe(true);
    expect(scene({ path: "backward" })).toBe(false);
    const schema = readJson<{ properties: { path: { oneOf: { enum?: string[] }[] } } }>("schema/scene-0.1.schema.json");
    expect(schema.properties.path.oneOf[1]!.enum).toEqual([...PATH_MODES]);
  });

  it("is read from a tour station and reset by one that leaves it out", () => {
    const problems: string[] = [];
    expect(readTourScene({ lens: "path", path: "gate" }, problems)).toEqual({ lens: "path", path: "gate" });
    expect(readTourScene({ lens: "path", path: "sideways" }, problems)).toEqual({ lens: "path" });
    expect(problems[0]).toMatch(/^scene.path "sideways" is unknown; questions: gate, between, onward\.$/);
    expect(stationScene({ scene: { lens: "path", select: ["A"] }, text: "t" }).path).toBeNull();
    expect(stationScene({ scene: { lens: "path", select: ["A"], path: "onward" }, text: "t" }).path).toBe("onward");
  });
});
