import { describe, expect, it } from "vitest";
import {
  buildCity,
  CAR_PARK_TEXT,
  carParkId,
  carParkReason,
  carParks,
  carParkSign,
  carParkUsers,
  cityDependants,
  cityDependantSets,
  decodeCity,
  encodeCity,
  Flag,
  NodeKind,
  specialPlaces,
  type CityPackage,
  type Model,
} from "@codecivitas/core";
import { makeModel, type EdgeSpec, type ProjectSpec, type TypeSpec } from "./model-builder.js";

/** A solution of small projects: every project has three types A0.. in its own namespace. */
function solution(projects: ProjectSpec[], depends: [from: string, to: string][] = []): Model {
  const types: TypeSpec[] = [];
  for (const p of projects) for (let k = 0; k < 3; k++) types.push({ project: p.name, ns: p.name, name: `A${k}` });
  const edges: EdgeSpec[] = depends.map(([from, to]) => [`${from}|${from}.A0`, `${to}|${to}.A0`]);
  return makeModel(projects, types, edges, "Shop.sln");
}

const nodeOf = (city: CityPackage, name: string): number => {
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.City && city.strings[city.labelRef[i]!] === name) return i;
  throw new Error(`no city ${name}`);
};
const label = (city: CityPackage, node: number): string => city.strings[city.labelRef[node]!]!;

/** Core is used by three, Api and Data by one each, Web and Lone by nobody. */
const { city } = buildCity(
  solution(
    [{ name: "Shop.Core" }, { name: "Shop.Data" }, { name: "Shop.Api" }, { name: "Shop.Web" }, { name: "Shop.Lone" }],
    [
      ["Shop.Data", "Shop.Core"],
      ["Shop.Api", "Shop.Core"],
      ["Shop.Api", "Shop.Data"],
      ["Shop.Web", "Shop.Core"],
      ["Shop.Web", "Shop.Api"],
    ],
  ),
);

describe("car parks: the rule", () => {
  it("gives every city other cities depend on one, with one car for each of them, the most used first", () => {
    expect(carParks(city).map((p) => `${label(city, p.node)} ${p.count}`)).toEqual(["Shop.Core 3", "Shop.Api 1", "Shop.Data 1"]);
    for (const p of carParks(city)) expect(city.kind[p.node]).toBe(NodeKind.City);
  });

  it("names the cities whose cars stand on it, by ID, and none for a city nobody depends on", () => {
    expect(carParkUsers(city, nodeOf(city, "Shop.Core")).map((i) => label(city, i))).toEqual(["Shop.Api", "Shop.Data", "Shop.Web"]);
    expect(carParkUsers(city, nodeOf(city, "Shop.Data")).map((i) => label(city, i))).toEqual(["Shop.Api"]);
    expect(carParkUsers(city, nodeOf(city, "Shop.Web"))).toEqual([]);
    expect(carParkUsers(city, nodeOf(city, "Shop.Lone"))).toEqual([]);
    for (const p of carParks(city)) expect(carParkUsers(city, p.node)).toHaveLength(p.count);
  });

  it("counts what the market is chosen by", () => {
    const counts = cityDependants(city);
    for (const p of carParks(city)) expect(counts.get(p.node)).toBe(p.count);
    for (const [node, users] of cityDependantSets(city)) {
      expect(counts.get(node)).toBe(users.size);
      expect(users.has(node)).toBe(false);
    }
    // Seven projects use the core of this solution and nothing else: the market stands where the fullest car park is.
    const names = ["Shop.Api", "Shop.Web", "Shop.Jobs", "Shop.Mail", "Shop.Sync", "Shop.Admin", "Shop.Batch"];
    const hub = buildCity(solution([{ name: "Shop.Core" }, ...names.map((name) => ({ name }))], names.map((n): [string, string] => [n, "Shop.Core"]))).city;
    const market = specialPlaces(hub).find((p) => p.kind === "market")!;
    expect(carParks(hub)).toEqual([{ node: market.node, count: market.count }]);
  });

  it("leaves out a project that was not analysed, and has none before the city is laid out in full", () => {
    const flags = city.flags.slice();
    const data = nodeOf(city, "Shop.Data");
    flags[data] = flags[data]! | Flag.NotAnalyzed;
    const partly: CityPackage = { ...city, flags };
    expect(carParks(partly).map((p) => label(city, p.node))).toEqual(["Shop.Core", "Shop.Api"]);
    expect(carParks({ ...city, stage: "preview" } as CityPackage)).toEqual([]);
    expect(carParks(null)).toEqual([]);
    expect(carParks(undefined)).toEqual([]);
  });

  it("says the same after the transport encoding", () => {
    const back = decodeCity(JSON.parse(JSON.stringify(encodeCity(city))));
    expect(carParks(back)).toEqual(carParks(city));
    expect(carParkUsers(back, nodeOf(back, "Shop.Core"))).toEqual(carParkUsers(city, nodeOf(city, "Shop.Core")));
  });
});

describe("car parks: the words", () => {
  it("names the reason with the number and the project, one and many", () => {
    const [core, api] = carParks(city);
    expect(carParkReason(city, core!)).toBe("3 projects depend on Shop.Core");
    expect(carParkReason(city, api!)).toBe("1 project depends on Shop.Api");
    expect(carParkSign(city, core!)).toBe("car park: 3 projects depend on Shop.Core");
    expect(carParkReason(city, { node: core!.node, count: 1234 })).toBe("1,234 projects depend on Shop.Core");
  });

  it("names a car park across the wire by the ID of its city", () => {
    expect(carParks(city).map((p) => carParkId(city, p))).toEqual(["p:Shop.Core", "p:Shop.Api", "p:Shop.Data"]);
  });

  it("says in the legend what the key says", () => {
    expect(CAR_PARK_TEXT.legend).toBe(`${CAR_PARK_TEXT.word}: one parked car for every project that depends on this one`);
    expect(CAR_PARK_TEXT.meaning.startsWith("one parked car for every project that depends on this one")).toBe(true);
  });
});
