import { describe, expect, it } from "vitest";
import { buildCity, decodeCity, encodeCity, type Model } from "@codecivitas/core";
import { makeModel, type ProjectSpec } from "../../core/test/model-builder.js";
import { landscapeLook } from "../src/landscape-look.js";

const projects: ProjectSpec[] = [
  { name: "App", folder: "apps" },
  { name: "Web", folder: "apps" },
  { name: "Lib", folder: "libs" },
  { name: "Lone", folder: "lonely" },
];
const types = projects.map((p) => ({ project: p.name, ns: p.name, name: "Main", members: 8 }));
const ref = (p: string) => `${p}|${p}.Main`;

function model(): Model {
  const m = makeModel(projects, types, [
    [ref("Web"), ref("App"), "call", 40],
    [ref("App"), ref("Lib"), "call", 120],
    [ref("Lib"), ref("App"), "call", 1],
  ]);
  m.projects.find((p) => p.name === "Lib")!.friends = ["App"];
  return m;
}

describe("look about the landscape", () => {
  it("names the borders, the crossings, what runs against the flow and which folders are independent", () => {
    const lines = landscapeLook(buildCity(model()).city);
    expect(lines).toEqual([
      "Landscape: forest around 4 cities, water around 3 folders, mountains on three sides, coast in the south.",
      "Crossings: 1 road, 2 bridges, 1 footbridge (InternalsVisibleTo); 1 against the flow (a project depends on one further north): Lib → App.",
      "No bridge, so independent of each other: lonely has no bridge to any neighbour.",
    ]);
  });

  it("says the same after the transport encoding, and nothing for a package without landscape", () => {
    const { city } = buildCity(model());
    expect(landscapeLook(decodeCity(JSON.parse(JSON.stringify(encodeCity(city)))))).toEqual(landscapeLook(city));
    const { areas: _a, crossings: _c, crossingPath: _p, ...old } = city;
    expect(landscapeLook({ ...old })).toEqual([]);
    expect(landscapeLook(null)).toEqual([]);
  });
});
