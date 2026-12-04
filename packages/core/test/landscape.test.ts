import { describe, expect, it } from "vitest";
import {
  allocateCity,
  AREA_STRIDE,
  buildCity,
  checkCity,
  cityCrossings,
  Crossing,
  CROSSING_STRIDE,
  CROSSING_TEXT,
  CrossingFlag,
  crossingWidth,
  decodeCity,
  encodeCity,
  friendLinks,
  hasLandscape,
  Landscape,
  LANDSCAPE_TEXT,
  landscapeAreas,
  LAYOUT,
  layoutSite,
  lotOf,
  NodeKind,
  summarizeLandscape,
  type CityPackage,
  type Model,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "../../sample/src/generator.js";
import { addTracks, emptyTracks, landscapeAreasOf, layCrossings, route, type Tracks } from "../src/layout/landscape.js";
import { readJson } from "./helpers.js";
import { crossingWater, landscapeProblems } from "./landscape-check.js";
import {
  makeModel,
  nodeIndex,
  siblingConflicts,
  unchangedShare,
  type EdgeSpec,
  type ProjectSpec,
  type TypeSpec,
} from "./model-builder.js";

const shop = readJson<Model>("schema/examples/shop.model.json");
const bytes = (city: CityPackage) => JSON.stringify(encodeCity(city));

/** One type per project, so every project is a city with content. */
const typesOf = (projects: ProjectSpec[]): TypeSpec[] => projects.flatMap((p) => [0, 1, 2].map((i) => ({ project: p.name, ns: p.name, name: `T${i}`, members: 4 + i * 5 })));
const ref = (project: string, i = 0) => `${project}|${project}.T${i}`;

/** Width of the belt around a node: how far its area reaches beyond the north edge of its lot. */
function beltWidth(city: CityPackage, node: number): number {
  const north = landscapeAreas(city).find((a) => a.node === node && a.d > 0 && a.z + a.d === lotOf(city, node)[1]);
  return north ? north.d : 0;
}

describe("landscape on the shop example", () => {
  const { city } = buildCity(shop);
  const at = nodeIndex(city);

  it("has forest around cities, water around regions, mountains and a coast in the south", () => {
    expect(checkCity(city)).toEqual([]);
    expect(landscapeProblems(city)).toEqual([]);
    expect(hasLandscape(city)).toBe(true);
    const areas = landscapeAreas(city);
    expect(areas.length * AREA_STRIDE).toBe(city.areas!.length);
    const kindOf = (id: string) => new Set(areas.filter((a) => a.node === at.get(id)).map((a) => a.kind));
    expect(kindOf("p:Shop.Core")).toEqual(new Set([Landscape.Forest]));
    expect(kindOf("~r:src")).toEqual(new Set([Landscape.Water]));
    const s = summarizeLandscape(city);
    expect(s.mountains).toBe(true);
    expect(s.coast).toBe("south");
    expect(s.waters).toBe(2);
    expect(s.forests).toBe(shop.projects.length);
    expect(city.crossingsComplete).toBe(true);
    expect(s.complete).toBe(true);
  });

  it("puts a road or bridge on every main connection and travels in the binary form", () => {
    const crossings = cityCrossings(city);
    expect(crossings.length).toBeGreaterThan(0);
    expect(city.crossings!.length).toBe(crossings.length * CROSSING_STRIDE);
    const links = city.links!;
    for (let k = 0; k < links.length; k += 3) {
      expect(crossings.some((c) => c.from === links[k] && c.to === links[k + 1] && c.kind !== Crossing.Footbridge), `link ${k / 3}`).toBe(true);
    }
    const decoded = decodeCity(JSON.parse(bytes(city)));
    expect(checkCity(decoded)).toEqual([]);
    expect(cityCrossings(decoded)).toEqual(crossings);
    expect(landscapeAreas(decoded)).toEqual(landscapeAreas(city));
  });

  it("is deterministic and independent of the row order", () => {
    const reversed: Model = { ...shop, projects: [...shop.projects].reverse(), types: [...shop.types].reverse(), edges: [...shop.edges].reverse() };
    expect(bytes(buildCity(reversed).city)).toBe(bytes(city));
  });

  it("keeps an older package without landscape valid", () => {
    const encoded = encodeCity(city);
    const { areas: _a, crossings: _c, crossingPath: _p, ...columns } = encoded.columns;
    const old = decodeCity({ ...encoded, columns });
    expect(checkCity(old)).toEqual([]);
    expect(hasLandscape(old)).toBe(false);
    expect(cityCrossings(old)).toEqual([]);
    expect(summarizeLandscape(old)).toMatchObject({ forests: 0, waters: 0, mountains: false, coast: null, bridges: 0, unbridged: [], islands: [] });
  });
});

describe("borders by how much two neighbours share", () => {
  // Region "apps": A and B work closely together, C has nothing to do with them. Region "libs": L, used by A and C.
  const projects: ProjectSpec[] = [
    { name: "A", folder: "apps" },
    { name: "B", folder: "apps" },
    { name: "C", folder: "apps" },
    { name: "L", folder: "libs" },
    { name: "M", folder: "libs" },
    { name: "Lone", folder: "lonely" },
  ];
  const edges: EdgeSpec[] = [
    [ref("A"), ref("B"), "call", 60],
    [ref("B", 1), ref("A", 1), "call", 40],
    [ref("A", 2), ref("L"), "call", 5],
    [ref("C"), ref("L"), "call", 30],
    [ref("M"), ref("L", 1), "use", 3],
  ];
  const model = makeModel(projects, typesOf(projects), edges);
  const built = buildCity(model);
  const { city } = built;
  const at = nodeIndex(city);
  const node = (id: string) => at.get(id)!;

  it("gives a wide forest to a city that shares little with its neighbours, and keeps the street minimum for close ones", () => {
    expect(checkCity(city)).toEqual([]);
    expect(landscapeProblems(city)).toEqual([]);
    expect(siblingConflicts(city)).toBe(0);
    const half = LAYOUT.regionGap / 2;
    expect(beltWidth(city, node("p:A"))).toBe(half + LAYOUT.margins[0]);
    expect(beltWidth(city, node("p:B"))).toBe(half + LAYOUT.margins[0]);
    expect(beltWidth(city, node("p:C"))).toBe(half + LAYOUT.margins[2]);
    // Belts of two cities never overlap, so the forest between them is at least the gap plus both margins.
    const [ax, , aw] = lotOf(city, node("p:A"));
    const [cx] = lotOf(city, node("p:C"));
    const [bx, , bw] = lotOf(city, node("p:B"));
    for (const [x0, w0, x1] of [[ax, aw, cx], [bx, bw, cx]] as const) if (x0! + w0! <= x1!) expect(x1! - (x0! + w0!)).toBeGreaterThanOrEqual(LAYOUT.regionGap + LAYOUT.margins[2]);
  });

  it("bridges two regions that depend on each other, and none between independent ones", () => {
    const crossings = cityCrossings(city);
    const between = (a: string, b: string) => crossings.filter((c) => (c.sides[0] === node(a) && c.sides[1] === node(b)) || (c.sides[0] === node(b) && c.sides[1] === node(a)));
    expect(between("~r:apps", "~r:libs").length).toBe(2);
    expect(between("~r:apps", "~r:libs").every((c) => c.kind === Crossing.Bridge)).toBe(true);
    const road = crossings.filter((c) => c.kind === Crossing.Road && city.parent[c.from] === node("~r:apps"));
    expect(road.map((c) => [c.from, c.to]).sort()).toEqual([[node("p:A"), node("p:B")], [node("p:B"), node("p:A")]].sort());
    expect(road.find((c) => c.from === node("p:A"))!.width).toBe(crossingWidth(60));
    const s = summarizeLandscape(city);
    expect(s.unbridged).toEqual(expect.arrayContaining([[node("~r:apps"), node("~r:lonely")].sort((x, y) => x - y) as [number, number]]));
    expect(s.islands).toEqual([node("~r:lonely")]);
    // The road inside libs (M uses L, 3 locations) is a road through the forest, not a ferry: ferries are for water.
    expect(crossings.find((c) => c.from === node("p:M"))!.kind).toBe(Crossing.Road);
  });

  it("keeps the margins with the plan even when the dependencies change", () => {
    const loose = makeModel(projects, typesOf(projects), [[ref("C"), ref("A"), "call", 500], [ref("A"), ref("C"), "call", 500]]);
    const fresh = buildCity(loose).city;
    expect(beltWidth(fresh, nodeIndex(fresh).get("p:C")!)).toBe(LAYOUT.regionGap / 2); // C now works closely with A
    const carried = buildCity(loose, { plan: built.plan });
    expect(unchangedShare(city, carried.city)).toBe(1);
    expect(beltWidth(carried.city, node("p:C"))).toBe(LAYOUT.regionGap / 2 + LAYOUT.margins[2]);
    expect(carried.plan.margins).toEqual(built.plan.margins);
    expect(landscapeProblems(carried.city)).toEqual([]);
  });

  it("shows the belts of the plan in the site stage", () => {
    const site = layoutSite({ source: { provider: "sln", solution: "Test.sln" }, projects: model.projects }, { plan: built.plan });
    expect(checkCity(site)).toEqual([]);
    expect(landscapeProblems(site)).toEqual([]);
    expect(site.crossings).toBeUndefined();
    const s = nodeIndex(site);
    expect(beltWidth(site, s.get("p:C")!)).toBe(beltWidth(city, node("p:C")));
    // Without a plan nothing is known about dependencies: every belt is the half gap.
    const plain = layoutSite({ source: { provider: "sln", solution: "Test.sln" }, projects: model.projects });
    expect(landscapeProblems(plain)).toEqual([]);
    expect(beltWidth(plain, nodeIndex(plain).get("p:C")!)).toBe(LAYOUT.regionGap / 2);
  });
});

describe("crossings: against the flow, ferry, footbridge", () => {
  const projects: ProjectSpec[] = [
    { name: "App", folder: "apps" },
    { name: "Lib", folder: "libs" },
    { name: "Far", folder: "far" },
  ];
  // App depends on Lib strongly; Lib reaches back once: against the flow. Far uses Lib once: the only, weak connection.
  const edges: EdgeSpec[] = [
    [ref("App"), ref("Lib"), "call", 80],
    [ref("Lib", 1), ref("App", 1), "call", 1],
    [ref("Far"), ref("Lib", 2), "use", 2],
  ];
  const model = makeModel(projects, typesOf(projects), edges);
  model.projects.find((p) => p.name === "Lib")!.friends = ["App", "Nowhere", "lib"];
  const { city } = buildCity(model);
  const at = nodeIndex(city);
  const node = (id: string) => at.get(id)!;
  const crossings = cityCrossings(city);

  it("marks the dependency that points north", () => {
    expect(landscapeProblems(city)).toEqual([]);
    const back = crossings.find((c) => c.from === node("p:Lib") && c.to === node("p:App") && c.kind !== Crossing.Footbridge)!;
    expect(back.flags & CrossingFlag.Against).toBeTruthy();
    const down = crossings.find((c) => c.from === node("p:App") && c.to === node("p:Lib"))!;
    expect(down.flags & CrossingFlag.Against).toBe(0);
    expect(down.kind).toBe(Crossing.Bridge);
    expect(down.width).toBe(crossingWidth(80));
    // The path runs from the side of the dependent city to the other.
    const [ax, az, aw, ad] = lotOf(city, node("~r:apps"));
    const [x0, z0] = down.path[0]!;
    expect(x0 >= ax && x0 <= ax + aw && z0 >= az && z0 <= az + ad).toBe(true);
    expect(summarizeLandscape(city).against).toBe(1);
  });

  it("makes the only, weak connection over water a ferry", () => {
    const far = crossings.filter((c) => c.from === node("p:Far"));
    expect(far.map((c) => c.kind)).toEqual([Crossing.Ferry]);
    expect(summarizeLandscape(city).ferries).toBe(1);
  });

  it("puts a footbridge for InternalsVisibleTo next to the bridge of the same two sides", () => {
    expect(friendLinks(model)).toEqual([{ from: "p:App", to: "p:Lib" }]);
    const door = crossings.filter((c) => c.kind === Crossing.Footbridge);
    expect(door.length).toBe(1);
    expect(door[0]).toMatchObject({ from: node("p:App"), to: node("p:Lib"), width: LAYOUT.footbridgeWidth, locations: 0 });
    const bridge = crossings.find((c) => c.from === node("p:App") && c.to === node("p:Lib") && c.kind === Crossing.Bridge)!;
    const gap = Math.abs(door[0]!.path[0]![0] - bridge.path[0]![0]) + Math.abs(door[0]!.path[0]![1] - bridge.path[0]![1]);
    expect(gap).toBeGreaterThan(0);
    expect(gap).toBeLessThanOrEqual(3 * (bridge.width + LAYOUT.footbridgeWidth));
    expect(summarizeLandscape(city).footbridges).toBe(1);
  });

  it("names every kind in the words of the legend", () => {
    for (const kind of Object.values(Landscape)) expect(LANDSCAPE_TEXT[kind].legend).toMatch(/^[a-z]+: /);
    for (const kind of Object.values(Crossing)) expect(CROSSING_TEXT[kind].legend.startsWith(CROSSING_TEXT[kind].word)).toBe(true);
  });
});

describe("every two regions that depend on each other have a crossing", () => {
  // Fifteen cities in one region, all strongly connected: 210 connections, more than the main ones of the package.
  const crowd = Array.from({ length: 15 }, (_, i) => ({ name: `C${String(i).padStart(2, "0")}`, folder: "crowd" }));
  const projects: ProjectSpec[] = [...crowd, { name: "Out", folder: "out" }];
  const edges: EdgeSpec[] = [];
  for (const a of crowd) for (const b of crowd) if (a !== b) edges.push([ref(a.name), ref(b.name), "call", 100]);
  edges.push([ref("Out"), ref("C03"), "use", 1]);
  const { city } = buildCity(makeModel(projects, typesOf(projects), edges));
  const at = nodeIndex(city);

  it("adds a crossing beyond the main connections, marked as minor", () => {
    expect(city.links!.length / 3).toBe(200);
    expect(checkCity(city)).toEqual([]);
    expect(landscapeProblems(city)).toEqual([]);
    const out = cityCrossings(city).filter((c) => c.from === at.get("p:Out"));
    expect(out.length).toBe(1);
    expect(out[0]!.flags & CrossingFlag.Minor).toBeTruthy();
    expect(out[0]!.kind).toBe(Crossing.Ferry);
    expect(summarizeLandscape(city).islands).toEqual([]);
  });

  it("finds a way for every connection, also around other cities", () => {
    const roads = cityCrossings(city).filter((c) => c.kind === Crossing.Road);
    expect(roads.length).toBe(200);
    expect(roads.some((c) => c.path.length > 2)).toBe(true);
  });
});

describe("a way through a tight strip", () => {
  // Region R holds city A in the north, a region W over its whole width in the middle and city B in the south. The way
  // from A to B has to go round W, through the strip of 10 m between W and the border of R.
  const city = allocateCity(5, { provider: "test", solution: "Tight.sln" }, "full");
  const lots = [
    [0, 0, 400, 420],
    [50, 50, 300, 300],
    [60, 60, 80, 40],
    [60, 110, 280, 180],
    [60, 300, 80, 40],
  ];
  const kinds = [NodeKind.Land, NodeKind.Region, NodeKind.City, NodeKind.Region, NodeKind.City];
  const parents = [-1, 0, 1, 1, 1];
  lots.forEach((l, i) => {
    city.lot.set(l, i * 4);
    city.kind[i] = kinds[i]!;
    city.parent[i] = parents[i]!;
    city.subtreeEnd[i] = i <= 1 ? 5 : i + 1;
  });
  city.strings = ["x"];
  city.areas = landscapeAreasOf(city, [
    { node: 1, kind: Landscape.Water, width: 12 },
    { node: 2, kind: Landscape.Forest, width: 10 },
    { node: 3, kind: Landscape.Water, width: 10 },
    { node: 4, kind: Landscape.Forest, width: 10 },
  ]);

  it("takes a narrower road where the full width does not fit", () => {
    const laid = layCrossings(city, [{ from: 2, to: 4, locations: 5000, flags: 0 }]);
    city.crossings = laid.crossings;
    city.crossingPath = laid.path;
    expect(laid.unrouted).toBe(0);
    const [c] = cityCrossings(city);
    expect(crossingWidth(5000)).toBe(LAYOUT.crossingWidthMax);
    expect(c!.width).toBe(8); // 10 m and 2 m clearance do not fit into 10 m
    expect(c!.path.length).toBeGreaterThan(2);
    expect(checkCity(city)).toEqual([]);
    expect(landscapeProblems(city)).toEqual([]);
    expect(laid.laid.has("2:4")).toBe(true);
  });
});

/** A city package from lots, kinds and parents in pre-order, with a belt of 10 m around every region and city. */
function handmade(lots: number[][], kinds: number[], parents: number[]): CityPackage {
  const n = lots.length;
  const city = allocateCity(n, { provider: "test", solution: "Hand.sln" }, "full");
  const below = (i: number, root: number) => {
    for (let p = parents[i]!; p >= 0; p = parents[p]!) if (p === root) return true;
    return false;
  };
  lots.forEach((l, i) => {
    city.lot.set(l, i * 4);
    city.kind[i] = kinds[i]!;
    city.parent[i] = parents[i]!;
    let end = i + 1;
    while (end < n && below(end, i)) end++;
    city.subtreeEnd[i] = end;
  });
  city.strings = ["x"];
  const belts = kinds.slice(1).map((k, i) => ({ node: i + 1, kind: k === NodeKind.Region ? Landscape.Water : Landscape.Forest, width: 10 }));
  city.areas = landscapeAreasOf(city, belts);
  return city;
}

describe("a bridge crosses the water, it does not run along it", () => {
  // Region P holds the regions A, C and B side by side, each with a river of 10 m around it that reaches the northern
  // border of P. C stands between A and B, so the way from a to b goes round C: in the north along the river (the
  // shorter way), or in the south over the meadow below C.
  const R = NodeKind.Region;
  const C = NodeKind.City;
  const city = handmade(
    [
      [0, 0, 700, 400],
      [20, 20, 600, 300],
      [30, 30, 100, 100],
      [50, 50, 60, 60],
      [150, 30, 340, 110],
      [170, 50, 300, 70],
      [510, 30, 100, 100],
      [530, 50, 60, 60],
    ],
    [NodeKind.Land, R, R, C, R, C, R, C],
    [-1, 0, 1, 2, 1, 4, 1, 6],
  );
  const laid = layCrossings(city, [
    { from: 3, to: 7, locations: 5, flags: 0 },
    { from: 3, to: 5, locations: 5, flags: 0 },
  ]);
  city.crossings = laid.crossings;
  city.crossingPath = laid.path;
  const [around, next] = cityCrossings(city);
  const [aroundWater, nextWater] = crossingWater(city);

  it("goes round over land instead of along the river, and crosses each river once", () => {
    expect(laid.unrouted).toBe(0);
    expect(checkCity(city)).toEqual([]);
    expect(landscapeProblems(city)).toEqual([]);
    expect(Math.max(...around!.path.map(([, z]) => z))).toBeGreaterThan(150);
    // Only the rivers of its own two sides, straight across.
    expect(aroundWater!.wet).toBe(20);
    expect(aroundWater!.longest).toBe(10);
  });

  it("crosses straight between two neighbours", () => {
    expect(next!.path.length).toBe(2);
    expect(nextWater!.wet).toBe(20);
  });

  it("leaves the lots and the landscape as they are", () => {
    const lot = Float32Array.from(city.lot);
    const areas = Float32Array.from(city.areas!);
    layCrossings(city, [{ from: 7, to: 3, locations: 500, flags: 0 }]);
    expect(city.lot).toEqual(lot);
    expect(city.areas).toEqual(areas);
  });
});

describe("ways that have to run along a river share it", () => {
  // C fills the middle from the northern to the southern border, with its river all round: a way from a to b runs
  // along the river in the north or in the south, both the same length. The anchors lie a little to the north.
  const a = { x0: 0, z0: 0, x1: 20, z1: 20 };
  const b = { x0: 200, z0: 0, x1: 220, z1: 20 };
  const c = { x0: 40, z0: -40, x1: 180, z1: 60 };
  const bounds = { x0: -20, z0: -50, x1: 240, z1: 70 };
  const river = [{ x0: 30, z0: -50, x1: 190, z1: 70 }];
  const lay = (tracks: Tracks) => route(a, b, [c], bounds, 4, [10, 8], [210, 8], [], river, 0, tracks)!;
  const zs = (p: number[]) => p.filter((_, k) => k % 2 === 1);

  it("takes the side of its anchors when it is alone", () => {
    expect(Math.min(...zs(lay(emptyTracks())))).toBeLessThan(0);
  });

  it("joins the deck of an earlier way on the other side", () => {
    const tracks = emptyTracks();
    addTracks(tracks, [10, 20, 10, 64, 210, 64, 210, 20]);
    const p = lay(tracks);
    expect(Math.min(...zs(p))).toBeGreaterThanOrEqual(0);
    expect(zs(p)).toContain(64);
  });

  it("merges the tracks on one line", () => {
    const tracks = emptyTracks();
    addTracks(tracks, [0, 0, 10, 0]);
    addTracks(tracks, [30, 0, 40, 0]);
    addTracks(tracks, [20, 0, 5, 0]);
    addTracks(tracks, [7, 5, 7, -5]);
    expect(tracks.alongX.get(0)).toEqual([0, 20, 30, 40]);
    expect(tracks.alongZ.get(7)).toEqual([-5, 5]);
  });
});

describe("crossings of the sample city stay out of the rivers", () => {
  // Preset S without members. Before the cost of water the longest stretch over water was about 900 m, half of all
  // metres of bridge lay over water, and the ferry ran 265 m along a river (then about 600 m, a quarter, 26 m; with
  // the shore of ccl-3 about 20 m, a twentieth; see `shore.test.ts`).
  const { city } = buildCity(generateModel({ ...PRESETS.S, members: false }));
  const crossings = cityCrossings(city);
  const water = crossingWater(city);

  it("keeps bridges short over water", () => {
    const bridges = water.filter((_, k) => crossings[k]!.kind === Crossing.Bridge || crossings[k]!.kind === Crossing.Ferry);
    const wet = bridges.reduce((s, w) => s + w.wet, 0);
    const length = bridges.reduce((s, w) => s + w.length, 0);
    expect(wet / length).toBeLessThan(0.32);
    expect(Math.max(...bridges.map((w) => w.longest))).toBeLessThan(700);
    const ferry = water.find((_, k) => crossings[k]!.kind === Crossing.Ferry)!;
    expect(ferry.wet).toBeLessThan(100);
    expect(landscapeProblems(city)).toEqual([]);
    expect(city.crossingsComplete).toBe(true);
  });
});
