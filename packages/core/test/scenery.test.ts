import { describe, expect, it } from "vitest";
import {
  buildCity,
  Crossing,
  CROSSING_TEXT,
  crossingText,
  DEFAULT_SCENERY,
  isScenery,
  Landscape,
  LANDSCAPE_TEXT,
  landscapeText,
  legendIn,
  PLAN_SCHEMA,
  roadLegendIn,
  SCENERIES,
  SCENERY_TEXT,
  sceneryOf,
} from "../src/index.js";
import { makeModel } from "./model-builder.js";

const KINDS = [Landscape.Forest, Landscape.Water, Landscape.Mountains, Landscape.Coast];
const meaning = (legend: string) => legend.slice(legend.indexOf(": ") + 2);

describe("the sceneries", () => {
  it("are at least three, the first being the one everything had before there was a choice", () => {
    expect(SCENERIES.length).toBeGreaterThanOrEqual(3);
    expect(SCENERIES[0]).toBe(DEFAULT_SCENERY);
    expect(DEFAULT_SCENERY).toBe("woodland");
    for (const s of SCENERIES) expect(SCENERY_TEXT[s].name.length).toBeGreaterThan(0);
    expect(new Set(SCENERIES.map((s) => SCENERY_TEXT[s].name)).size).toBe(SCENERIES.length);
  });

  it("read a stored value: unknown, missing and wrong types are the default", () => {
    for (const s of SCENERIES) expect(isScenery(s)).toBe(true);
    for (const v of [undefined, null, "", "Winter", "desert", 1, {}, ["winter"]]) {
      expect(isScenery(v)).toBe(false);
      expect(sceneryOf(v)).toBe(DEFAULT_SCENERY);
    }
    expect(sceneryOf("winter")).toBe("winter");
  });
});

describe("the words of the landscape in a scenery", () => {
  it("are those of core for the default scenery, the same objects", () => {
    expect(landscapeText()).toBe(LANDSCAPE_TEXT);
    expect(landscapeText(DEFAULT_SCENERY)).toBe(LANDSCAPE_TEXT);
    expect(crossingText(DEFAULT_SCENERY)).toBe(CROSSING_TEXT);
  });

  it("name every border in every scenery, and the four borders of a scenery by four different names", () => {
    for (const s of SCENERIES) {
      const text = landscapeText(s);
      for (const k of KINDS) {
        expect(text[k].word.length, `${s} ${k}`).toBeGreaterThan(0);
        expect(text[k].legend.startsWith(`${text[k].word}: `), `${s} ${k}`).toBe(true);
      }
      expect(new Set(KINDS.map((k) => text[k].word)).size, s).toBe(KINDS.length);
    }
  });

  it("mean the same in every scenery: the sentence after the word is that of the default scenery", () => {
    for (const s of SCENERIES) {
      for (const k of KINDS) expect(meaning(landscapeText(s)[k].legend), `${s} ${k}`).toBe(meaning(LANDSCAPE_TEXT[k].legend));
      for (const c of [Crossing.Road, Crossing.Bridge, Crossing.Ferry, Crossing.Footbridge]) {
        expect(meaning(crossingText(s)[c].legend), `${s} ${c}`).toBe(meaning(CROSSING_TEXT[c].legend));
        // A way is called the same everywhere.
        expect(crossingText(s)[c].word).toBe(CROSSING_TEXT[c].word);
        expect(crossingText(s)[c].many).toBe(CROSSING_TEXT[c].many);
      }
    }
  });

  it("let the road name the belt it runs through", () => {
    expect(crossingText("winter")[Crossing.Road].legend).toBe("road through the pine forest: a dependency between two projects");
    expect(crossingText("south")[Crossing.Road].legend).toBe("road through the olive grove: a dependency between two projects");
    for (const s of SCENERIES) expect(crossingText(s)[Crossing.Road].legend).toContain(landscapeText(s)[Landscape.Forest].word);
    // The other ways say what they said.
    expect(crossingText("winter")[Crossing.Bridge]).toBe(CROSSING_TEXT[Crossing.Bridge]);
  });

  it("put a name into a legend without touching its meaning", () => {
    expect(legendIn("forest: separate projects; the wider, the less they share", "olive grove")).toBe("olive grove: separate projects; the wider, the less they share");
    expect(legendIn("no colon here", "x")).toBe("x");
    expect(roadLegendIn("road through the forest: a dependency", "forest", "pine forest")).toBe("road through the pine forest: a dependency");
  });
});

describe("the scenery and the layout", () => {
  it("is no input and no output of the layout: neither the city package nor the plan knows it", () => {
    const model = makeModel(
      [{ name: "App", folder: "apps" }, { name: "Lib", folder: "libs" }],
      [
        { project: "App", ns: "App", name: "Main", members: 4 },
        { project: "Lib", ns: "Lib", name: "Main", members: 4 },
      ],
      [["App|App.Main", "Lib|Lib.Main", "call", 3]],
    );
    const built = buildCity(model);
    expect(built.plan.schema).toBe(PLAN_SCHEMA);
    expect(Object.keys(built.plan)).not.toContain("scenery");
    expect(Object.keys(built.city)).not.toContain("scenery");
    expect(JSON.stringify(built.plan)).not.toMatch(/scenery|winter|woodland/);
  });
});
