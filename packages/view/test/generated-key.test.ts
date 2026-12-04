import { describe, expect, it } from "vitest";
import { Flag } from "@codecivitas/core";
import { cityKey } from "../src/ui/panels.js";
import { gridCity } from "./helpers.js";

const words = (city: Parameters<typeof cityKey>[0], flat = false) => cityKey(city, false, false, false, flat).flatMap((s) => s.entries.map((e) => e.word));

describe("generated code in the key to the city", () => {
  it("names the panel grid only where the city has generated code, and tells it from a brownfield", () => {
    const { city, buildings } = gridCity();
    expect(words(city)).not.toContain("panel grid on the walls");
    city.flags[buildings[0]![0]!] = city.flags[buildings[0]![0]!]! | Flag.Generated;
    expect(words(city)).toContain("panel grid on the walls");
    const entry = cityKey(city).flatMap((s) => s.entries).find((e) => e.word === "panel grid on the walls")!;
    expect(entry.meaning).toMatch(/generated code/);
    expect(entry.meaning).toMatch(/gravel/);
    // The 2D map draws no facades.
    expect(words(city, true)).not.toContain("panel grid on the walls");
  });
});
