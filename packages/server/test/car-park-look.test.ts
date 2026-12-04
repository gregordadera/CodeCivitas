import { describe, expect, it } from "vitest";
import { buildCity, carParkId, carParks, decodeCity, encodeCity, type Model } from "@codecivitas/core";
import { makeModel, type EdgeSpec, type ProjectSpec, type TypeSpec } from "../../core/test/model-builder.js";
import { CAR_PARKS_NAMED, carParkLook } from "../src/car-park-look.js";

/** Every project has three types; `depends` are pairs of project names. */
function model(names: string[], depends: [from: string, to: string][]): Model {
  const projects: ProjectSpec[] = names.map((name) => ({ name }));
  const types: TypeSpec[] = [];
  for (const p of projects) for (let k = 0; k < 3; k++) types.push({ project: p.name, ns: p.name, name: `A${k}` });
  const edges: EdgeSpec[] = depends.map(([from, to]) => [`${from}|${from}.A0`, `${to}|${to}.A0`]);
  return makeModel(projects, types, edges, "Shop.sln");
}

/** Core is used by three, Api and Data by one each. */
const { city } = buildCity(
  model(
    ["Shop.Core", "Shop.Data", "Shop.Api", "Shop.Web"],
    [
      ["Shop.Data", "Shop.Core"],
      ["Shop.Api", "Shop.Core"],
      ["Shop.Api", "Shop.Data"],
      ["Shop.Web", "Shop.Core"],
      ["Shop.Web", "Shop.Api"],
    ],
  ),
);
const ids = carParks(city).map((p) => carParkId(city, p));
const TAIL = " They are not types: each lies on free building land of its city.";

describe("look about the car parks", () => {
  it("names each car park with its number, the fullest first, by the rule where no window reports", () => {
    expect(carParkLook(city)).toEqual([`Car parks by the rule (one parked car for every project that depends on the city): Shop.Core 3, Shop.Api 1, Shop.Data 1.${TAIL}`]);
  });

  it("says on the map what the window draws", () => {
    expect(carParkLook(city, { drawn: 3, missing: [] })).toEqual([`Car parks on the map (one parked car for every project that depends on the city): Shop.Core 3, Shop.Api 1, Shop.Data 1.${TAIL}`]);
  });

  it("names apart what the window leaves out", () => {
    expect(ids).toEqual(["p:Shop.Core", "p:Shop.Api", "p:Shop.Data"]);
    expect(carParkLook(city, { drawn: 2, missing: ["p:Shop.Core"] })).toEqual([
      `Car parks on the map (one parked car for every project that depends on the city): Shop.Api 1, Shop.Data 1.${TAIL} Not on the map, its city has no free land for it: Shop.Core 3.`,
    ]);
    expect(carParkLook(city, { drawn: 1, missing: ["p:Shop.Core", "p:Shop.Data"] })[0]).toMatch(/: Shop\.Api 1\. They are not types.* Not on the map, their cities have no free land for them: Shop\.Core 3, Shop\.Data 1\.$/);
    // The window draws none.
    expect(carParkLook(city, { drawn: 0, missing: ids })).toEqual(["Car parks (one parked car for every project that depends on the city): none on the map, their cities have no free land for them: Shop.Core 3, Shop.Api 1, Shop.Data 1."]);
    // The window names only some of those it leaves out: the rest is counted, and no city is named as drawn.
    expect(carParkLook(city, { drawn: 0, missing: ["p:Shop.Core"] })).toEqual(["Car parks (one parked car for every project that depends on the city): none on the map, their cities have no free land for them: Shop.Core 3, and 2 more."]);
    expect(carParkLook(city, { drawn: 1, missing: ["p:Shop.Core"] })).toEqual([
      `Car parks on the map (one parked car for every project that depends on the city): 1 of the 3 cities other projects depend on.${TAIL} Not on the map, their cities have no free land for them: Shop.Core 3, and 1 more.`,
    ]);
  });

  it("says so where the window draws none and names none", () => {
    expect(carParkLook(city, { drawn: 0, missing: [] })).toEqual(["Car parks (one parked car for every project that depends on the city): none on the map."]);
  });

  it("trusts the rule where the window shows another city", () => {
    expect(carParkLook(city, { drawn: 1, missing: ["p:Shop.Elsewhere"] })).toEqual(carParkLook(city));
  });

  it("counts the rest behind the first eight", () => {
    // Twelve libraries; library k is used by 12 - k apps.
    const libs = Array.from({ length: 12 }, (_, k) => `Shop.Lib${String(k).padStart(2, "0")}`);
    const apps = Array.from({ length: 12 }, (_, k) => `Shop.App${String(k).padStart(2, "0")}`);
    const depends: [string, string][] = [];
    libs.forEach((lib, k) => apps.slice(0, 12 - k).forEach((app) => depends.push([app, lib])));
    const many = buildCity(model([...libs, ...apps], depends)).city;
    expect(carParks(many)).toHaveLength(12);
    const line = carParkLook(many, { drawn: 12, missing: [] })[0]!;
    expect(line).toContain(": Shop.Lib00 12, Shop.Lib01 11, ");
    expect(line).toContain(`Shop.Lib0${CAR_PARKS_NAMED - 1} ${12 - (CAR_PARKS_NAMED - 1)}, and 4 more cities with 1 to 4 each.`);
    // All of the rest alike: one number.
    const flat = buildCity(model([...libs, ...apps], libs.map((lib): [string, string] => [apps[0]!, lib]))).city;
    expect(carParkLook(flat)[0]).toContain(", and 4 more cities with 1 each.");
  });

  it("says the same after the transport encoding, and nothing where no city is depended on", () => {
    expect(carParkLook(decodeCity(JSON.parse(JSON.stringify(encodeCity(city)))))).toEqual(carParkLook(city));
    expect(carParkLook(buildCity(model(["Shop.Core", "Shop.Api"], [])).city)).toEqual([]);
    expect(carParkLook(buildCity(model(["Shop.Core", "Shop.Api"], [])).city, { drawn: 0, missing: [] })).toEqual([]);
    expect(carParkLook(null)).toEqual([]);
  });
});
