import { describe, expect, it } from "vitest";
import {
  buildCity,
  decodeCity,
  encodeCity,
  gatesOf,
  NodeKind,
  readTour,
  stationNumbers,
  type CityPackage,
  type EdgeKind,
  type Model,
  type Origin,
  type Scene,
  type TourInfo,
} from "@codecivitas/core";
import {
  DEFAULT_PATH_VIEW,
  gateLabels,
  gateSign,
  gatePattern,
  paintPath,
  PATH_COLORS,
  pathCard,
  pathChips,
  pathChoices,
  pathFor,
  pathHover,
  pathKey,
  pathLegendLine,
  pathList,
  PATH_LIMITED_NONE,
  PATH_LIMITED_SOME,
  pathSentence,
  pathRowCount,
  pathSelectionCard,
  pathWalkTour,
  shownWays,
} from "../src/app/path.js";
import { LOCAL_TOUR_ID, LocalTour } from "../src/app/local-tour.js";
import { NodeState } from "../src/render/types.js";
import { DRAWN_LENSES, lensInfo } from "../src/ui/cockpit.js";
import { sameView, viewOf } from "../src/ui/history.js";
import { makeModel, tid } from "../../core/test/model-builder.js";

/** As the window gets it: encoded by the server, decoded here. Gates come only from the columns of the package. */
const asWindow = (city: CityPackage) => decodeCity(JSON.parse(JSON.stringify(encodeCity(city))));
const ref = (name: string, tests: string[] = []) => (tests.includes(name) ? `App.Tests|App.Tests.${name}` : `App|App.${name}`);
function graph(typeNames: string[], edges: [string, string, EdgeKind?, number?, boolean?][], tests: string[] = []): Model {
  return makeModel(
    [{ name: "App" }, { name: "App.Tests", isTest: true }],
    [...typeNames.map((name) => ({ project: "App", ns: "App", name })), ...tests.map((name) => ({ project: "App.Tests", ns: "App.Tests", name }))],
    edges.map(([a, b, kind, count, uncertain]) => [ref(a, tests), ref(b, tests), kind ?? "call", count ?? 1, uncertain ?? false]),
  );
}
const cityOf = (m: Model) => asWindow(buildCity(m).city);
const nodeOf = (city: CityPackage, name: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (city.strings[city.labelRef[i]!] === name && city.kind[i] === NodeKind.Building) return i;
  throw new Error(`no node ${name}`);
};
const id = (name: string, tests: string[] = []) => tid(ref(name, tests));
const labelOf = (city: CityPackage) => (x: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (city.strings[city.idRef[i]!] === x) return city.strings[city.labelRef[i]!]!;
  return x;
};

/** Program (entry point by a certain role) → OrdersController; AdminController; both controllers gates by name. */
function shopModel(): Model {
  const m = graph(
    ["Program", "OrdersController", "AdminController", "OrderService", "IRepo", "Repo", "Lonely", "Helper"],
    [
      ["Program", "OrdersController", "use"],
      ["OrdersController", "OrderService", "call"],
      ["AdminController", "OrderService", "use"],
      ["OrderService", "IRepo", "call"],
      ["Repo", "IRepo", "inherit"],
      ["OrdersTest", "Helper", "call"],
    ],
    ["OrdersTest"],
  );
  const role = (name: string, value: string, source: Origin) => (m.types.find((t) => t.id === tid(ref(name)))!.role = { value, source });
  role("Program", "EntryPoint", "fact");
  return m;
}

describe("lens Path in the window: the city gates", () => {
  const c = cityOf(shopModel());
  const g = pathFor(c, [], null, null)!;

  it("shows the gates without a selection, in the dusk, each in the colour of its kind and the pattern of its origin", () => {
    expect(g.mode).toBe("gates");
    const p = paintPath(c, g);
    expect(p.daylight).toBe("dusk");
    expect(p.arcs).toEqual([]);
    const program = nodeOf(c, "Program");
    const orders = nodeOf(c, "OrdersController");
    expect(p.palette![p.colors![program]!]).toBe(PATH_COLORS.gates.entry);
    expect(p.palette![p.colors![orders]!]).toBe(PATH_COLORS.gates.request);
    // A certain role solid, a name dotted; the rest recedes, tests too.
    expect(p.states[program]).toBe(NodeState.Highlighted);
    expect(p.states[orders]).toBe(NodeState.Highlighted | NodeState.Dotted);
    expect(p.states[nodeOf(c, "OrderService")]).toBe(NodeState.Dimmed);
    expect(p.states[nodeOf(c, "OrdersTest")]).toBe(NodeState.Dimmed);
    // Kept per answer: the same object again.
    expect(paintPath(c, g)).toBe(p);
  });

  it("gives each city one sign of its gates at its southern edge, then names the entry points", () => {
    const labels = gateLabels(c, gatesOf(c));
    expect(labels.map((l) => l.text)).toEqual(["3 gates: 2 request, 1 entry", "Program · entry point"]);
    const sign = labels[0]!;
    expect(sign.color).toBe(PATH_COLORS.gates.request);
    const o = sign.node * 4;
    expect(sign.at!.z).toBeGreaterThan(c.lot[o + 1]! + c.lot[o + 3]!);
    expect(sign.at!.x).toBeCloseTo(c.lot[o]! + c.lot[o + 2]! / 2, 6);
    expect(labels[1]!.at).toBeUndefined();
    // One kind: its own words; none: no sign.
    expect(gateSign({ gates: 1, byKind: { message: 1 } })).toEqual({ text: "1 message handler", kind: "message" });
    expect(gateSign({ gates: 151, byKind: { request: 151 } })!.text).toBe("151 request gates");
    expect(gateSign({ gates: 0, byKind: {} })).toBeNull();
  });

  it("tells the patterns apart only where the gates have more than one origin", () => {
    expect(gatePattern({ source: "usage", certain: true })).toBe("solid");
    expect(gatePattern({ source: "role", certain: true })).toBe("solid");
    expect(gatePattern({ source: "role", certain: false })).toBe("hatch");
    expect(gatePattern({ source: "name", certain: false })).toBe("dots");
    // Only names: no pattern, the legend says where they come from.
    const names = cityOf(graph(["OrdersController", "S"], [["OrdersController", "S"]]));
    const p = paintPath(names, pathFor(names, [], null, null));
    expect(p.states[nodeOf(names, "OrdersController")]).toBe(NodeState.Highlighted);
    expect(pathKey(names, pathFor(names, [], null, null)).rows.some((r) => r.label === "dotted")).toBe(false);
  });

  it("has a key with each kind, tests and the patterns, a legend line, chips and a list per city", () => {
    const key = pathKey(c, g);
    expect(key.title).toBe("Path · the city gates");
    expect(key.rows.map((r) => r.label)).toEqual(["entry points", "request gates", "tests", "solid", "dotted"]);
    expect(pathLegendLine(c, g).map((x) => x.text)).toEqual(["entry points 1", "request gates 2"]);
    expect(pathChips(c, [], g, labelOf(c)).map((x) => x.text)).toEqual(["3 gates in 1 city", "Select a type: the way from its nearest gate"]);
    const list = pathList(c, g)!;
    expect(list.rows.map((r) => [r.cells.name, r.cells.kind, r.cells.origin])).toEqual([
      ["Program", "entry point", "certain role"],
      ["AdminController", "request gate", "from names"],
      ["OrdersController", "request gate", "from names"],
    ]);
    expect(list.sections![0]!.title).toBe("Gates per city");
    expect(list.sections![0]!.rows[0]!.cells).toMatchObject({ city: "App", gates: 3, kinds: "1 entry point, 2 request gates" });
    expect(pathRowCount(c, g)).toBe(3);
    // No question without a selection.
    expect(pathChoices(c, [], g)).toEqual([]);
  });

  it("stays in daylight without the relations of a full city", () => {
    expect(paintPath(null, g).daylight).toBe("day");
    expect(paintPath(c, null).daylight).toBe("day");
  });
});

describe("lens Path in the window: from the gates", () => {
  const c = cityOf(shopModel());
  const select = [id("Repo")];
  const r = pathFor(c, select, null, null)!;
  const orders = nodeOf(c, "OrdersController");
  const admin = nodeOf(c, "AdminController");
  const service = nodeOf(c, "OrderService");
  const irepo = nodeOf(c, "IRepo");
  const repo = nodeOf(c, "Repo");

  it("draws the way from the nearest gate in front, station by station, the other gate quieter", () => {
    expect(r.mode).toBe("gate");
    expect(shownWays(r).map((w) => w.role)).toEqual(["gate", "gate"]);
    const p = paintPath(c, r);
    expect(p.daylight).toBe("dusk");
    // The gate keeps its kind colour, the stations glow, the rest recedes.
    expect(p.palette![p.colors![orders]!]).toBe(PATH_COLORS.gates.request);
    expect(p.palette![p.colors![service]!]).toBe(PATH_COLORS.station);
    expect(p.palette![p.colors![repo]!]).toBe(PATH_COLORS.station);
    expect(p.states[repo]).toBe(NodeState.Highlighted);
    expect(p.states[nodeOf(c, "Lonely")]).toBe(NodeState.Dimmed);
    // Arcs: the quiet way first and faint, the front one last and strong; dispatch dotted in the colour of inheritance.
    const front = p.arcs.slice(-3);
    expect(front.map((a) => [a.from, a.to])).toEqual([[orders, service], [service, irepo], [irepo, repo]]);
    expect(front.every((a) => a.opacity === undefined && a.arc.distance === 1)).toBe(true);
    expect(front[2]!.pattern).toBe("dotted");
    expect(front[2]!.arc.kind).toBe("inherit");
    expect(front[0]!.pattern).toBeUndefined();
    const quiet = p.arcs.slice(0, 3);
    expect(quiet[0]!.from).toBe(admin);
    expect(quiet.every((a) => a.opacity === 0.3 && a.arc.distance === 2)).toBe(true);
  });

  it("numbers the stations of the way in front: first and last before the middle", () => {
    const p = paintPath(c, r);
    expect(p.labels.map((l) => l.text)).toEqual(["1 · OrdersController · request gate", "4 · Repo", "2 · OrderService", "3 · IRepo"]);
    expect(p.labels[0]!.color).toBe(PATH_COLORS.gates.request);
    // The numbers are those of `stationNumbers`, as `look` gives them.
    const numbers = stationNumbers(c.nodeCount, shownWays(r)[0]!.way);
    expect(numbers[irepo]).toBe(3);
  });

  it("switches the way in front", () => {
    const p = paintPath(c, r, { way: 1, station: null });
    expect(p.labels[0]!.text).toBe("1 · AdminController · request gate");
    expect(p.arcs.slice(-3)[0]!.from).toBe(admin);
    expect(p.arcs.slice(0, 3).every((a) => a.opacity === 0.3)).toBe(true);
    // A way beyond the last one is the last one.
    expect(paintPath(c, r, { way: 9, station: null }).labels[0]!.text).toBe("1 · AdminController · request gate");
  });

  it("marks the station a walk shows with ▶ and names it first after the ends", () => {
    const p = paintPath(c, r, { way: 0, station: 2 });
    expect(p.labels.map((l) => l.text)).toEqual(["1 · OrdersController · request gate", "4 · Repo", "▶ 3 · IRepo", "2 · OrderService"]);
  });

  it("asks its question in the filter bar: the question, the ways, the answer, how many gates reach it, the walk", () => {
    const choices = pathChoices(c, select, r);
    expect(choices.map((x) => x.label)).toEqual(["Question", "Way"]);
    expect(choices[0]!.options.map((o) => [o.text, o.on, o.pick])).toEqual([
      ["From the gates", true, { path: null }],
      ["Between two", false, { path: "between" }],
      ["Onward", false, { path: "onward" }],
    ]);
    expect(choices[1]!.options.map((o) => o.title)).toEqual(["Way 1: from the request gate OrdersController, 3 steps", "Way 2: from the request gate AdminController, 3 steps"]);
    const chips = pathChips(c, select, r, labelOf(c));
    expect(chips.map((x) => x.text)).toEqual(["Repo", "3 steps from OrdersController", "3 of 3 gates reach it", "▶ Walk this path"]);
    expect(chips[0]!.remove).toEqual({ select: [] });
    expect(chips.at(-1)!.pick).toEqual({ walk: true });
  });

  it("lists the stations with step and places, the other way as a section; a row flies there", () => {
    const list = pathList(c, r)!;
    expect(list.title).toBe("From OrdersController (request gate) · 3 steps · 2 calls, 1 dispatch step");
    expect(list.rows.map((x) => [x.cells.n, x.cells.name, x.cells.step])).toEqual([
      [1, "OrdersController", "start"],
      [2, "OrderService", "calls (1 place)"],
      [3, "IRepo", "calls (1 place)"],
      [4, "Repo", "is implemented by"],
    ]);
    expect(list.rows.every((x) => x.look === true)).toBe(true);
    expect(list.sections!.map((s) => s.title.split(" ·")[0])).toEqual(["Way 2 from AdminController"]);
    expect(pathRowCount(c, r)).toBe(4);
  });

  it("says the station under the pointer and on the card", () => {
    expect(pathHover(c, r, irepo)).toBe("station 3 of 4 · calls (1 place)");
    expect(pathHover(c, r, admin)).toBe("station 1 of 4 (way 2) · request gate");
    expect(pathHover(c, r, nodeOf(c, "Lonely"))).toBe("not on the way");
    const card = pathCard(c, r, irepo)!;
    expect(card.join(" ")).toContain("3");
    expect(pathCard(c, r, nodeOf(c, "Lonely"))).not.toBeNull();
  });

  it("explains the kinds of step in its key, dispatch dotted", () => {
    const key = pathKey(c, r);
    expect(key.rows.map((x) => x.label)).toEqual(["▶ from OrdersController", "from AdminController", "calls", "type use", "dispatch"]);
    expect(key.rows.find((x) => x.label === "dispatch")!.swatch).toBe("dotted");
    expect(key.notes![0]).toBe("3 steps from the request gate OrdersController; 3 of 3 gates reach it.");
  });

  it("makes a tour of the way in front that keeps the question and frames each station", () => {
    const tour = pathWalkTour(c, r, DEFAULT_PATH_VIEW, select, undefined)!;
    expect(tour.title).toBe("From the request gate OrdersController to Repo");
    expect(tour.stations.map((s) => s.title)).toEqual(["1. OrdersController", "2. OrderService", "3. IRepo", "4. Repo"]);
    for (const s of tour.stations) {
      expect(s.scene).toMatchObject({ select, lens: "path", path: null, focus: null, camera: { distance: "building" } });
      expect(s.scene.marks).toBeUndefined();
    }
    expect(tour.stations[2]!.scene.camera!.frame).toEqual([id("IRepo")]);
    // The tour reader takes it as it is.
    expect(readTour(JSON.parse(JSON.stringify(tour))).problems).toEqual([]);
    // The second way.
    expect(pathWalkTour(c, r, { way: 1, station: null }, select, undefined)!.stations[0]!.title).toBe("1. AdminController");
    // Nothing to walk without a way.
    expect(pathWalkTour(c, pathFor(c, [id("Lonely")], null, null), DEFAULT_PATH_VIEW, [id("Lonely")], undefined)).toBeNull();
    expect(pathWalkTour(c, pathFor(c, [], null, null), DEFAULT_PATH_VIEW, [], undefined)).toBeNull();
  });
});

describe("lens Path in the window: long ways and the limit of the search", () => {
  it("walks a way of more than 30 stations as look's tour does: the first 29 and the last, and says which are left out", () => {
    const names = Array.from({ length: 40 }, (_, i) => `S${i}`);
    const c = cityOf(graph(names, names.slice(1).map((n, i): [string, string] => [names[i]!, n])));
    const select = [id("S0"), id("S39")];
    const r = pathFor(c, select, null, null)!;
    expect(r.mode === "between" && r.ways[0]!.stations.length).toBe(40);
    const tour = pathWalkTour(c, r, DEFAULT_PATH_VIEW, select, undefined)!;
    expect(tour.stations).toHaveLength(30);
    expect(tour.stations[29]!.title).toBe("40. S39");
    expect(tour.stations[29]!.scene.camera!.frame).toEqual([id("S39")]);
    expect(tour.stations[28]!.scene.camera!.frame).toEqual([id("S28")]);
    expect(tour.stations[0]!.text).toContain("stations 30 to 39 are left out");
    expect(tour.stations[29]!.text).toContain("(stations 30 to 39 are left out)");
  });

  it("says honestly when the search stopped at its limit, in the words of look", () => {
    const c = cityOf(graph(["A", "B", "C"], [["A", "B"], ["B", "C"]]));
    const select = [id("A"), id("C")];
    const found = pathFor(c, select, null, null)!;
    if (found.mode !== "between") throw new Error("between");
    const some = { ...found, limited: true };
    expect(pathKey(c, some).notes).toContain(PATH_LIMITED_SOME);
    expect(pathChips(c, select, some, labelOf(c)).map((x) => x.text).some((t) => t.endsWith("· search limit reached"))).toBe(true);
    expect(pathSentence(c, some)).toMatch(/the search stopped at its limit$/);
    const none = { ...found, ways: [], equal: 0, back: null, limited: true };
    expect(pathKey(c, none).notes).toContain(PATH_LIMITED_NONE);
    expect(pathKey(c, none).notes!.some((n) => n.startsWith("No way in either direction"))).toBe(false);
    expect(pathChips(c, select, none, labelOf(c)).map((x) => x.text)).toContain("none found within the search limit");
    expect(pathSentence(c, none)).toBe("No way from A to C found within the search limit");
  });
});

describe("lens Path in the window: between two and onward", () => {
  it("goes round a hub and names it, hatched", () => {
    const fill = Array.from({ length: 30 }, (_, i) => `F${i}`);
    const out = Array.from({ length: 10 }, (_, i) => `G${i}`);
    const edges: [string, string, EdgeKind?][] = [["A", "H"], ["H", "B"], ["A", "X"], ["X", "Y"], ["Y", "B"], ...fill.map((f): [string, string] => [f, "H"]), ...out.map((g): [string, string] => ["H", g])];
    const c = cityOf(graph(["A", "B", "H", "X", "Y", ...fill, ...out], edges));
    const r = pathFor(c, [id("A"), id("B")], null, null)!;
    expect(r.mode).toBe("between");
    const p = paintPath(c, r);
    const h = nodeOf(c, "H");
    expect(p.states[h]).toBe(NodeState.Highlighted | NodeState.Hatched);
    expect(p.palette![p.colors![h]!]).toBe(PATH_COLORS.hub);
    expect(p.labels.map((l) => l.text)).toContain("↷ round the hub H");
    expect(pathChoices(c, [id("A"), id("B")], r)[0]!.options.find((o) => o.on)!.pick).toEqual({ path: null });
  });

  it("dashes an uncertain step, colours each step by its kind", () => {
    const c = cityOf(graph(["A", "B", "C"], [["A", "B", "inject", 1, true], ["B", "C", "use"]]));
    const p = paintPath(c, pathFor(c, [id("A"), id("C")], null, null));
    expect(p.arcs.map((a) => [a.arc.kind, a.arc.uncertain])).toEqual([
      ["inject", true],
      ["use", false],
    ]);
    expect(p.arcs[0]!.color).not.toBe(p.arcs[1]!.color);
    expect(pathKey(c, pathFor(c, [id("A"), id("C")], null, null)).rows.some((r) => r.swatch === "dashed")).toBe(true);
  });

  it("says honestly when there is no way, and shows the way back", () => {
    const c = cityOf(graph(["A", "B", "C"], [["A", "B"]]));
    const back = pathFor(c, [id("B"), id("A")], null, null)!;
    expect(shownWays(back).map((w) => w.role)).toEqual(["back"]);
    const p = paintPath(c, back);
    expect(p.palette![p.colors![nodeOf(c, "A")]!]).toBe(PATH_COLORS.back);
    expect(pathChips(c, [id("B"), id("A")], back, labelOf(c)).map((x) => x.text)).toContain("no way · back in 1 step");
    const none = pathFor(c, [id("A"), id("C")], null, null)!;
    expect(shownWays(none)).toEqual([]);
    const q = paintPath(c, none);
    // Both ends still glow: they are what the question is about.
    expect(q.states[nodeOf(c, "A")]).toBe(NodeState.Highlighted);
    expect(q.states[nodeOf(c, "C")]).toBe(NodeState.Highlighted);
    expect(q.arcs).toEqual([]);
    expect(pathChips(c, [id("A"), id("C")], none, labelOf(c)).some((x) => x.pick !== undefined)).toBe(false);
    expect(pathList(c, none)!.rows).toEqual([]);
  });

  it("shows onward in stages, the strongest chain as the way, the direct steps from the selection", () => {
    const c = cityOf(graph(["A", "B", "C", "D", "E"], [["A", "B", "call", 3], ["B", "C"], ["C", "D"], ["A", "E", "use"]]));
    const select = [id("A")];
    const r = pathFor(c, select, "onward", null)!;
    expect(r.mode).toBe("onward");
    const p = paintPath(c, r);
    const a = nodeOf(c, "A");
    expect(p.palette![p.colors![nodeOf(c, "E")]!]).toBe(PATH_COLORS.onward[1]);
    expect(p.states[nodeOf(c, "E")]).toBe(NodeState.Highlighted);
    expect(p.arcs.some((x) => x.from === a && x.to === nodeOf(c, "E"))).toBe(true);
    expect(p.labels.map((l) => l.text)).toEqual(["1 · A", "4 · D", "2 · B", "3 · C", "E"]);
    expect(pathChoices(c, select, r)[0]!.options.find((o) => o.on)!.text).toBe("Onward");
    const list = pathList(c, r)!;
    expect(list.sections!.map((s) => s.title.split(/[,·]/)[0]!.trim())).toEqual(["Direct", "Reached"]);
    expect(list.sections![1]!.rows.map((x) => x.cells.distance)).toEqual([1, 1, 2, 3]);
    expect(pathWalkTour(c, r, DEFAULT_PATH_VIEW, select, "onward")!.stations[0]!.scene.path).toBe("onward");
  });

  it("answers several selected on one card", () => {
    const c = cityOf(graph(["A", "B"], [["A", "B"]]));
    const r = pathFor(c, [id("A"), id("B")], null, null);
    expect(pathSelectionCard(c, r)!.join(" ")).toContain("1 step");
  });
});

describe("lens Path: in the catalog, the history and the tour of the window", () => {
  it("is drawn, with its question and key 5", () => {
    expect(DRAWN_LENSES).toContain("path");
    expect(lensInfo("path")).toMatchObject({ name: "Path", key: "5" });
  });

  it("makes another question another view in the history, only in the lens Path", () => {
    const base = { select: ["t:a"], lens: "path", focus: null, open: null, camera: null, metric: undefined, marks: [] } as never;
    const a = viewOf({ ...(base as object), path: "onward" } as never);
    const b = viewOf(base);
    expect(a.path).toBe("onward");
    expect(sameView(a, b)).toBe(false);
    // The question the selection implies is the same as none.
    expect(sameView(viewOf({ ...(base as object), path: "gate" } as never), b)).toBe(true);
    expect(sameView({ ...a, lens: "overview" }, { ...b, lens: "overview" })).toBe(true);
  });

  const tour = () => {
    const c = cityOf(shopModel());
    const r = pathFor(c, [id("Repo")], null, null);
    return pathWalkTour(c, r, DEFAULT_PATH_VIEW, [id("Repo")], undefined)!;
  };
  const host = () => {
    const published: (TourInfo | null)[] = [];
    const played: [Scene, number, number][] = [];
    return { published, played, host: { publish: (i: TourInfo | null) => published.push(i), play: (s: Scene, id: number, index: number) => played.push([s, id, index]) } };
  };

  it("plays a walk as the server plays a tour: next, back, go, pause, resume, stop", () => {
    const h = host();
    const local = new LocalTour(h.host);
    local.start(tour(), (x) => ({ id: x, label: x }));
    expect(local.active && local.playing).toBe(true);
    expect(local.info!.id).toBeGreaterThan(LOCAL_TOUR_ID);
    expect(local.info!.total).toBe(4);
    expect(h.played.map((p) => p[2])).toEqual([0]);
    // The station's scene is complete: what it leaves out is reset (stationScene).
    expect(h.played[0]![0]).toMatchObject({ lens: "path", open: null, marks: [] });
    local.control("next", 0);
    local.control("next", 1);
    expect(local.index).toBe(2);
    local.control("back", 2);
    expect(local.index).toBe(1);
    local.control("go", undefined, 3);
    expect(local.index).toBe(3);
    local.control("go", undefined, 9);
    expect(local.index).toBe(3);
    // The bar's own step counts only while it plays at that station.
    local.pause("user");
    expect(local.info!).toMatchObject({ state: "paused", pausedBy: "user" });
    local.control("next", 3, undefined, true);
    expect(local.info!.state).toBe("paused");
    local.control("resume");
    expect(local.info!.pausedBy).toBeUndefined();
    expect(h.played.at(-1)![2]).toBe(3);
    // Next at the last station ends it, at that station.
    local.control("next", 3);
    expect(local.info!).toMatchObject({ state: "ended", index: 3 });
    local.clear();
    expect(local.active).toBe(false);
    expect(h.published.at(-1)).toBeNull();
  });

  it("stops, and a new walk gets a new id", () => {
    const h = host();
    const local = new LocalTour(h.host);
    local.start(tour(), () => null);
    const first = local.info!.id;
    local.control("stop");
    expect(local.info!.state).toBe("ended");
    local.start(tour(), () => null);
    expect(local.info!.id).toBe(first + 1);
    expect(local.info!.stations[0]!.symbols).toEqual([]);
  });
});
