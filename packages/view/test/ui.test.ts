import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  BUILDING_FORMS,
  BuildingForm,
  EMPTY_SCENE,
  NodeKind,
  type Arc,
  type CityPackage,
  type Model,
  type ResolvedScene,
} from "@codecivitas/core";
import { HISTORY_MAX, sameView, viewOf, ViewHistory } from "../src/ui/history.js";
import {
  askText,
  cityKey,
  contentRows,
  filterChips,
  floorLegend,
  legendItems,
  lookOfForm,
  memberRelationRows,
  relationRows,
  sortRows,
  type RelationsInfo,
} from "../src/ui/panels.js";
import { FLOOR_COLORS } from "../src/app/floors.js";
import { CUTAWAY_MARK_COLOR } from "../src/render/cutaway.js";
import {
  ago,
  buildingWord,
  childrenOf,
  compactPath,
  dataState,
  hoverText,
  pathSegments,
  placeText,
  siblingsOf,
  summarize,
  summaryLine,
} from "../src/ui/places.js";
import { initialsOf, matchCommands, SearchIndex, wordStarts } from "../src/ui/search.js";
import { ARC_KIND_COLORS } from "../src/render/arc-style.js";
import { RELATION_COLORS } from "../src/app/relations.js";
import { sampleCity } from "./helpers.js";
import { makeModel } from "../../core/test/model-builder.js";

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const STORE = "t:Shop.Core|Shop.Billing.IInvoiceStore";
const CONTROLLER = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";

const model = JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;
const shop: CityPackage = buildCity(model).city;
const idOf = (c: CityPackage, i: number) => c.strings[c.idRef[i]!]!;
const indexOf = (c: CityPackage, id: string) => {
  for (let i = 0; i < c.nodeCount; i++) if (idOf(c, i) === id) return i;
  return undefined;
};
const label = (c: CityPackage) => (id: string) => {
  const i = indexOf(c, id);
  return i === undefined ? id : c.strings[c.labelRef[i]!]!;
};

describe("search", () => {
  const index = new SearchIndex(shop);

  it("splits names into words and initials", () => {
    expect(initialsOf("InvoiceService")).toBe("is");
    expect(initialsOf("IInvoiceStore")).toBe("iis");
    expect(initialsOf("IOStream")).toBe("is"); // "IO" is one word, as in camel-case search of IDEs
    expect(initialsOf("Shop.Web")).toBe("sw");
    expect(wordStarts("RateProvider<TRegion>")).toEqual([0, 4, 13, 14]); // T and Region
  });

  it("ranks exact, prefix, initials, word and substring matches in that order", () => {
    const names = (q: string) => index.query(q).map((h) => h.label);
    expect(names("invoice")[0]).toBe("Invoice");
    expect(names("invoice").slice(1, 5)).toEqual(expect.arrayContaining(["InvoiceService", "InvoiceState", "InvoiceController"]));
    expect(names("is").slice(0, 2).sort()).toEqual(["InvoiceService", "InvoiceState"]);
    expect(names("store")).toContain("IInvoiceStore");
    const service = index.query("service");
    expect(service.find((h) => h.label === "InvoiceService")!.score).toBe(3);
  });

  it("narrows by place with more words and shows where a hit is", () => {
    const hits = index.query("web invoice");
    expect(hits.map((h) => h.label)).toEqual(["InvoiceController"]);
    expect(hits[0]!.where).toBe("src › Shop.Web › Controllers"); // the root namespace Shop.Web is named once
    expect(hits[0]!.kind).toBe(NodeKind.Building);
  });

  it("lists a place first and then what is only located in it", () => {
    const hits = index.query("billing");
    expect(hits[0]!.label).toBe("Billing");
    expect(hits[0]!.kind).toBe(NodeKind.District);
    expect(hits.slice(1).every((h) => h.where.includes("Billing"))).toBe(true);
  });

  it("ranks by the last segment of a dotted name, and production before tests on a tie", () => {
    const lab = buildCity(
      makeModel(
        [{ name: "ColorMixer.Lab.Core" }, { name: "ColorMixer.Lab.App" }, { name: "ColorMixer.Lab.Tests", isTest: true }],
        [
          { project: "ColorMixer.Lab.Core", ns: "ColorMixer.Lab.Core", name: "MixColorUseCase" },
          { project: "ColorMixer.Lab.Core", ns: "ColorMixer.Lab.Core", name: "ColorMixResult" },
          { project: "ColorMixer.Lab.App", ns: "ColorMixer.Lab.App", name: "Program" },
          { project: "ColorMixer.Lab.Core", ns: "ColorMixer.Lab.Core.Resolver", name: "Engine" },
          { project: "ColorMixer.Lab.Tests", ns: "ColorMixer.Lab.Tests.Resolver", name: "EngineTests" },
        ],
      ),
    ).city;
    const search = new SearchIndex(lab);
    const mix = search.query("mix");
    // The types with "Mix" in their own name come before the cities and districts that only start with ColorMixer.
    expect(mix.slice(0, 2).map((h) => h.label)).toEqual(["MixColorUseCase", "ColorMixResult"]);
    expect(mix.filter((h) => h.label.startsWith("ColorMixer.")).every((h) => h.score === 5)).toBe(true);
    // Two namespaces called Resolver: the one in production first.
    const resolver = search.query("resolver").filter((h) => h.score === 0);
    expect(resolver.map((h) => h.where)).toEqual([expect.stringContaining("ColorMixer.Lab.Core"), expect.stringContaining("ColorMixer.Lab.Tests")]);
    // A qualified query still finds the whole name.
    expect(search.query("colormixer.lab.app")[0]!.label).toBe("ColorMixer.Lab.App");
    expect(search.query("app")[0]!.label).toBe("ColorMixer.Lab.App");
  });

  it("finds nothing for an empty query or a missing name", () => {
    expect(index.query("   ")).toEqual([]);
    expect(index.query("zzzz")).toEqual([]);
  });

  it("answers in well under 100 ms on 20,000 types", () => {
    const big = new SearchIndex(sampleCity("M"));
    let worst = 0;
    for (const q of ["s", "service", "bs", "billing contracts", "zz", "a"]) {
      // The best of three runs: other test files run beside this one, and a pause of the machine is not the search.
      let best = Number.POSITIVE_INFINITY;
      for (let run = 0; run < 3; run++) {
        const t0 = performance.now();
        const hits = big.query(q);
        best = Math.min(best, performance.now() - t0);
        expect(hits.length).toBeLessThanOrEqual(50);
      }
      worst = Math.max(worst, best);
    }
    expect(worst).toBeLessThan(100);
  });

  it("matches commands by every word", () => {
    const commands = [
      { id: "a", label: "Relations lens" },
      { id: "b", label: "Relations: two steps" },
      { id: "c", label: "Overview lens" },
    ];
    expect(matchCommands(commands, "lens").map((c) => c.id)).toEqual(["a", "c"]);
    expect(matchCommands(commands, "rel step").map((c) => c.id)).toEqual(["b"]);
    expect(matchCommands(commands, "")).toHaveLength(3);
  });
});

describe("history", () => {
  const view = (select: string[], lens: ResolvedScene["lens"] = "overview"): ResolvedScene => ({ ...EMPTY_SCENE, select, lens });

  it("tells views apart by the metric of a lens that colours by one, and only there", () => {
    const complexity = (metric?: ResolvedScene["metric"]): ResolvedScene => ({ ...view([], "complexity"), ...(metric ? { metric } : {}) });
    expect(viewOf(complexity("lines")).metric).toBe("lines");
    expect(viewOf(complexity()).metric).toBeUndefined();
    expect(sameView(viewOf(complexity("lines")), viewOf(complexity("fanIn")))).toBe(false);
    // No metric is the lens's default: the same view as the default named.
    expect(sameView(viewOf(complexity()), viewOf(complexity("complexity")))).toBe(true);
    // A metric the lens does not use makes no difference.
    expect(sameView(viewOf({ ...view([]), metric: "lines" }), viewOf(view([])))).toBe(true);
  });

  it("goes back and forward over whole views and drops what lies ahead after a new view", () => {
    const h = new ViewHistory();
    expect(h.record(viewOf(view([])))).toBe(true);
    expect(h.record(viewOf(view([])))).toBe(false); // the same view is no new entry
    h.record(viewOf(view([SERVICE])));
    h.record(viewOf(view([SERVICE], "relations")));
    expect(h.back()!.lens).toBe("overview");
    expect(h.back()!.select).toEqual([]);
    expect(h.canBack).toBe(false);
    expect(h.forward()!.select).toEqual([SERVICE]);
    h.record(viewOf(view([STORE])));
    expect(h.canForward).toBe(false);
    expect(h.size).toBe(3);
  });

  it("compares focus settings, kinds in any order", () => {
    const a = viewOf({ ...view([SERVICE], "relations"), focus: { direction: "in", depth: 1, rest: "dim", kinds: ["call", "use"] } });
    const b = viewOf({ ...view([SERVICE], "relations"), focus: { direction: "in", depth: 1, rest: "dim", kinds: ["use", "call"] } });
    expect(sameView(a, b)).toBe(true);
    expect(sameView(a, { ...b, focus: { ...b.focus!, depth: 2 } })).toBe(false);
  });

  it("keeps at most HISTORY_MAX entries", () => {
    const h = new ViewHistory();
    for (let k = 0; k < HISTORY_MAX + 10; k++) h.record(viewOf(view([`t:X|T${k}`])));
    expect(h.size).toBe(HISTORY_MAX);
  });

  it("remembers per view whether it was seen in the city or on the map from above", () => {
    const h = new ViewHistory();
    h.record(viewOf(view([]))); // the land, in the city
    h.record(viewOf(view([SERVICE]))); // a building, in the city
    // M: the same view, now as a map. No new step; back must not just flip the map.
    expect(h.record(viewOf(view([SERVICE]), true))).toBe(false);
    expect(h.size).toBe(2);
    expect(h.current!.map).toBe(true);
    h.record(viewOf(view([STORE]), true)); // selected on the map
    expect(h.size).toBe(3);

    // Back: the building as it was left, on the map. Further back: the land, which was seen in the city.
    expect(h.back()).toMatchObject({ select: [SERVICE], map: true });
    expect(h.back()).toMatchObject({ select: [], map: false });
    // Forward again leads back onto the map.
    expect(h.forward()).toMatchObject({ select: [SERVICE], map: true });
    expect(h.forward()).toMatchObject({ select: [STORE], map: true });
  });

  it("remembers the member that was open in a view, without making reading on a step", () => {
    const h = new ViewHistory();
    const open = (select: string[], symbol: string | null): ResolvedScene => ({ ...view(select), open: symbol === null ? null : { symbol } });
    h.record(viewOf(open([SERVICE], null)));
    // The code opens and is read from member to member: still the same view.
    expect(h.record(viewOf(open([SERVICE], SERVICE)))).toBe(false);
    expect(h.record(viewOf(open([SERVICE], "m:Issue")))).toBe(false);
    expect(h.size).toBe(1);
    expect(h.current!.open).toBe("m:Issue");
    // Following a relation selects another building: a step.
    h.record(viewOf(open([STORE], "m:Save")));
    expect(h.back()).toMatchObject({ select: [SERVICE], open: "m:Issue" });
    expect(h.forward()).toMatchObject({ select: [STORE], open: "m:Save" });
    // Closing the code is noted for the view as well.
    h.record(viewOf(open([STORE], null)));
    expect(h.current!.open).toBeNull();
    expect(sameView(viewOf(open([STORE], "m:Save")), viewOf(open([STORE], null)))).toBe(true);
  });

  it("notes when a view from the map is looked at in the city again", () => {
    const h = new ViewHistory();
    h.record(viewOf(view([SERVICE]), true));
    h.record(viewOf(view([STORE]), true));
    // M back into the city while the second view shows.
    h.record(viewOf(view([STORE]), false));
    expect(h.size).toBe(2);
    expect(h.back()!.map).toBe(true);
    expect(h.forward()!.map).toBe(false);
    // City or map alone is not a different view.
    expect(sameView(viewOf(view([STORE]), true), viewOf(view([STORE]), false))).toBe(true);
    expect(viewOf(view([STORE])).map).toBe(false);
  });
});

describe("places", () => {
  const service = indexOf(shop, SERVICE)!;

  it("builds the path bar from the land to the node", () => {
    const segments = pathSegments(shop, service);
    expect(segments.map((s) => s.kind)).toEqual([NodeKind.Land, NodeKind.Region, NodeKind.City, NodeKind.District, NodeKind.Building]);
    expect(segments.slice(2).map((s) => s.label)).toEqual(["Shop.Core", "Billing", "InvoiceService"]);
  });

  it("shows a repeated name once and folds long paths", () => {
    const seg = (index: number, label: string, kind: NodeKind) => ({ index, label, kind });
    const land = seg(0, "Sim", NodeKind.Land);
    const region = seg(1, "src", NodeKind.Region);
    const web = seg(2, "Shop.Web", NodeKind.City);
    const root = seg(3, "Shop.Web", NodeKind.District);
    const controllers = seg(4, "Controllers", NodeKind.District);
    const type = seg(5, "InvoiceController", NodeKind.Building);
    expect(compactPath([land, region, web, root, controllers, type])).toEqual({ shown: [land, region, web, controllers, type], hidden: [] });
    expect(compactPath([land, region, web, root])).toEqual({ shown: [land, region, root], hidden: [] }); // the selected node stays
    expect(compactPath([land, region, web, root, controllers, type], 2)).toEqual({ shown: [land, controllers, type], hidden: [region, web] });
    expect(placeText(shop, indexOf(shop, CONTROLLER)!)).toBe("src › Shop.Web › Controllers");
  });

  it("lists children and siblings sorted by name", () => {
    const district = shop.parent[service]!;
    const siblings = siblingsOf(shop, service).map((i) => shop.strings[shop.labelRef[i]!]!);
    expect(siblings).toContain("InvoiceService");
    expect(siblings).toEqual([...siblings].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })));
    expect(childrenOf(shop, district)).toEqual(siblingsOf(shop, service));
    expect(siblingsOf(shop, 0)).toEqual([0]);
  });

  it("summarizes a project with its tallest buildings", () => {
    const core = indexOf(shop, "p:Shop.Core")!;
    const s = summarize(shop, core, 3);
    expect(s.buildings).toBeGreaterThan(3);
    expect(s.districts).toBeGreaterThanOrEqual(2);
    expect(s.tallest).toHaveLength(3);
    expect(shop.height[s.tallest[0]!]!).toBeGreaterThanOrEqual(shop.height[s.tallest[2]!]!);
    expect(summaryLine(s)).toMatch(/namespaces · \d+ types/);
    expect(summarize(shop, 0).notAnalysed).toBe(1);
  });

  it("says honestly what the data is", () => {
    expect(dataState({ state: "waiting", solution: "S.sln" }, null, null, 0)).toMatchObject({ text: "analysis running", tone: "busy" });
    expect(dataState({ state: "loading", solution: "S.sln", progress: 0.42 }, null, null, 0).text).toBe("analysis running · 42 %");
    const ready = dataState({ state: "ready", solution: "S.sln", revision: "abc" }, shop, 0, 3 * 60_000);
    expect(ready).toMatchObject({ text: "loaded 3 min ago · 1 project not analysed", tone: "warn" });
    expect(dataState({ state: "error", solution: "S.sln", message: "broken" }, null, null, 0)).toMatchObject({ tone: "warn", title: "broken" });
    expect([ago(10_000), ago(90 * 60_000), ago(3 * 86_400_000)]).toEqual(["just now", "1 h ago", "3 days ago"]);
  });
});

describe("panels", () => {
  const info = (over: Partial<RelationsInfo> = {}): RelationsInfo => ({ mode: "focus", collapse: "building", truncated: false, shown: 2, pending: false, incoming: 7, outgoing: 2, ...over });
  const scene = (over: Partial<ResolvedScene>): ResolvedScene => ({ ...EMPTY_SCENE, lens: "relations", select: [SERVICE], focus: { direction: "both", depth: 1, rest: "dim" }, ...over });

  it("shows no filter bar outside the relations lens", () => {
    expect(filterChips({ ...EMPTY_SCENE, select: [SERVICE] }, info(), label(shop))).toEqual([]);
  });

  it("names the selection and the counts, and lets each restriction go on its own", () => {
    const plain = filterChips(scene({}), info(), label(shop));
    expect(plain.map((c) => c.text)).toEqual(["InvoiceService", "7 arcs in · 2 arcs out"]);
    expect(plain[0]!.remove).toEqual({ select: [] });
    expect(plain[1]!.remove).toBeUndefined();

    const narrow = filterChips(scene({ focus: { direction: "in", depth: 2, rest: "isolate", kinds: ["call", "inherit"] } }), info({ collapse: "district", truncated: true }), label(shop));
    expect(narrow.map((c) => c.text)).toEqual([
      "InvoiceService",
      "only what uses it (7 arcs in)",
      "up to 2 steps away",
      "only calls, inheritance",
      "everything else hidden",
      "far ends grouped by namespace",
      "only the nearest and strongest shown",
    ]);
    expect(narrow[1]!.remove).toEqual({ focus: { direction: "both", depth: 2, rest: "isolate", kinds: ["call", "inherit"] } });
    expect(narrow[3]!.remove).toEqual({ focus: { direction: "in", depth: 2, rest: "isolate" } });
    expect(narrow[4]!.remove).toEqual({ focus: { direction: "in", depth: 2, rest: "dim", kinds: ["call", "inherit"] } });
  });

  it("explains the main connections when nothing is selected", () => {
    expect(filterChips(scene({ select: [] }), info({ mode: "network" }), label(shop)).map((c) => c.text)).toEqual(["main connections between projects"]);
  });

  it("names the floor the arcs start from, also without a selection", () => {
    const member = info({ member: "InvoiceService.Issue", incoming: 1, outgoing: 0 });
    expect(filterChips(scene({}), member, label(shop)).map((c) => c.text)).toEqual(["InvoiceService", "floor InvoiceService.Issue", "1 arc in · 0 arcs out"]);
    // A scene that only opens a member: no selection, but not the main connections either.
    const alone = filterChips(scene({ select: [] }), member, label(shop));
    expect(alone.map((c) => c.text)).toEqual(["floor InvoiceService.Issue", "1 arc in · 0 arcs out"]);
    expect(alone[0]!.remove).toBeUndefined();
  });

  it("explains the floors of an opened building in the legend", () => {
    const day = legendItems("overview", "overview", shop, undefined, { lens: "visibility", arcs: false, partial: true, counts: true });
    expect(day.slice(0, 4).map((i) => [i.swatch, i.color, i.text])).toEqual([
      ["box", FLOOR_COLORS.public, "floor: public member"],
      ["box", FLOOR_COLORS.internal, "not public"],
      ["frame", CUTAWAY_MARK_COLOR, "being read"],
      ["none", undefined, "pale floors: other file"],
    ]);
    expect(day.map((i) => i.text)).toContain("colour: project");
    // With a chosen floor warm and cool mean the same on floors and buildings: they are named once.
    const chosen = legendItems("relations", "focus", shop, new Set(["call"]), { lens: "relations", arcs: true, partial: false, counts: true });
    const boxes = chosen.filter((i) => i.swatch === "box").map((i) => i.color);
    expect(boxes).toEqual([FLOOR_COLORS.chosen, FLOOR_COLORS.dependency, FLOOR_COLORS.dependent, FLOOR_COLORS.mutual, FLOOR_COLORS.active, FLOOR_COLORS.idle]);
    expect(chosen.every((i) => i.text.length > 0)).toBe(true);
    // Relations of the type while a building is open: the roles of the buildings stay in the legend.
    const type = legendItems("relations", "focus", shop, new Set(["call"]), { lens: "relations", arcs: false, partial: false, counts: false });
    expect(type.map((i) => i.color)).toEqual(expect.arrayContaining([FLOOR_COLORS.plain, RELATION_COLORS.dependency, RELATION_COLORS.dependent]));
    // No opened building: the legend is the one from before.
    expect(legendItems("overview", "overview", shop, undefined, null)).toEqual(legendItems("overview", "overview", shop));
    expect(floorLegend({ lens: "visibility", arcs: false, partial: false, counts: false })).toHaveLength(3);
  });

  it("lists the relations of a member", () => {
    const hit = { kind: "method" as const, access: "public" as const, file: 0, line: 1 };
    const rows = memberRelationRows(
      {
        id: "m:Issue",
        known: true,
        callers: [{ ...hit, id: "m:Post", type: CONTROLLER, owner: "InvoiceController", name: "Post", edge: "call", count: 2 }],
        callees: [{ ...hit, id: "m:Save", type: STORE, owner: "IInvoiceStore", name: "Save", edge: "use", count: 5, uncertain: true }],
        moreCallers: 3,
        moreCallees: 0,
      },
      "InvoiceService.Issue",
      (id) => indexOf(shop, id),
    );
    expect(rows.title).toBe("2 relations of InvoiceService.Issue (3 more not listed)");
    expect(rows.rows.map((r) => [r.cells.name, r.cells.direction, r.cells.kind, r.cells.places, r.cells.certain])).toEqual([
      ["IInvoiceStore.Save", "used by the member", "type use", 5, "uncertain"],
      ["InvoiceController.Post", "uses the member", "calls", 2, ""],
    ]);
    expect(rows.rows[1]!.index).toBe(indexOf(shop, CONTROLLER));
  });

  it("gives every colour of the legend a word", () => {
    const focus = legendItems("relations", "focus", shop, new Set(["call"]));
    expect(focus.filter((i) => i.swatch === "box").map((i) => i.color)).toEqual([RELATION_COLORS.dependency, RELATION_COLORS.dependent, RELATION_COLORS.mutual]);
    expect(focus.filter((i) => i.swatch === "line").map((i) => i.color)).toEqual([ARC_KIND_COLORS.call]);
    expect(focus.every((i) => i.text.length > 0)).toBe(true);
    const overview = legendItems("overview", "overview", shop);
    expect(overview.map((i) => i.text)).toEqual(expect.arrayContaining(["colour: project", "main connections", "not analysed"]));
    expect(legendItems("relations", "network", shop).filter((i) => i.swatch === "line")).toHaveLength(5);
  });

  it("lists the relations of the focus, strongest first, and sorts by any column", () => {
    const arcs: Arc[] = [
      { from: CONTROLLER, to: SERVICE, kind: "call", count: 7, edges: 1, uncertain: false, distance: 1 },
      { from: SERVICE, to: STORE, kind: "inject", count: 1, edges: 1, uncertain: false, distance: 1 },
      { from: "t:Shop.Web|Shop.Web.Program", to: CONTROLLER, kind: "use", count: 3, edges: 1, uncertain: false, distance: 2 },
    ];
    const list = relationRows(arcs, [SERVICE], (id) => indexOf(shop, id), label(shop));
    expect(list.rows.map((r) => r.cells.name)).toEqual(["InvoiceController", "Program", "IInvoiceStore"]);
    expect(list.rows[0]!.cells.direction).toBe("uses the selection");
    expect(list.rows[2]!.cells.direction).toBe("used by the selection");
    expect(list.rows[1]!.cells.via).toBe("InvoiceController");
    expect(sortRows(list.rows, "name", "asc").map((r) => r.cells.name)).toEqual(["IInvoiceStore", "InvoiceController", "Program"]);
    expect(list.title).toBe("3 relations of InvoiceService");
  });

  it("lists what a place contains", () => {
    const list = contentRows(shop, 0);
    expect(list.rows.length).toBeGreaterThan(0);
    expect(list.columns.map((c) => c.key)).toContain("types");
    const district = shop.parent[indexOf(shop, SERVICE)!]!;
    const types = contentRows(shop, district);
    expect(types.columns.map((c) => c.key)).toEqual(["name", "kind", "building", "height"]);
    // The kind of building of every type, as on its sign under the pointer.
    const byName = new Map(types.rows.map((r) => [r.cells.name, r.cells.building]));
    expect(byName.get("InvoiceService")).toBe("office");
    expect(byName.get("IInvoiceStore")).toBe("framework");
    // Places that are not buildings have no kind of building, and a list without types has no such column.
    expect(list.rows.every((r) => r.cells.building === "")).toBe(true);
    expect(list.columns.map((c) => c.key)).toEqual(["name", "kind", "types"]);
    // A project with namespaces and types side by side names the buildings and counts the types.
    let web = indexOf(shop, CONTROLLER)!;
    while (shop.kind[web] !== NodeKind.City) web = shop.parent[web]!;
    let mixed = web;
    for (let i = web; i < shop.subtreeEnd[web]!; i++) {
      const kinds = new Set(contentRows(shop, i).rows.map((r) => r.cells.kind));
      if (kinds.size > 1) mixed = i;
    }
    const both = contentRows(shop, mixed);
    expect(new Set(both.rows.map((r) => r.cells.kind)).size).toBe(2);
    expect(both.columns.map((c) => c.key)).toEqual(["name", "kind", "building", "types"]);
  });

  it("names the place under the pointer and says what it is", () => {
    const service = indexOf(shop, SERVICE)!;
    expect(hoverText(shop, service)).toBe("InvoiceService · office");
    expect(hoverText(shop, indexOf(shop, STORE)!)).toBe("IInvoiceStore · framework");
    // A role the model is sure of is named plainly; one it inferred is named as a guess.
    const controller = indexOf(shop, CONTROLLER)!;
    expect(hoverText(shop, controller)).toBe("InvoiceController · town hall");
    const invoice = indexOf(shop, "t:Shop.Core|Shop.Billing.Invoice")!;
    expect(buildingWord(shop, invoice)).toBe("house (guessed)");
    expect(hoverText(shop, invoice)).toBe("Invoice · house (guessed)");
    // A public service is named by its own word, even while it is drawn as another form.
    const form = new Uint8Array(shop.form!);
    form[service] = BuildingForm.Police;
    expect(hoverText({ ...shop, form }, service)).toBe("InvoiceService · police station");
    const district = shop.parent[service]!;
    expect(hoverText(shop, district)).toBe(`${label(shop)(idOf(shop, district))} · namespace`);
    let project = district;
    while (shop.kind[project] !== NodeKind.City) project = shop.parent[project]!;
    expect(hoverText(shop, project)).toBe("Shop.Core · project");
    // The land is everywhere: no sign. Nodes outside the package: none either.
    expect(hoverText(shop, 0)).toBeNull();
    expect(hoverText(shop, shop.nodeCount)).toBeNull();
    // A package without the townscape columns still names its buildings, by their roof.
    const old: CityPackage = { ...shop };
    delete old.form;
    delete old.traits;
    expect(hoverText(old, indexOf(shop, STORE)!)).toBe("IInvoiceStore · framework");
    expect(hoverText(old, controller)).toBe("InvoiceController · office");
  });

  it("names what the townscape means in the legend of the overview", () => {
    const texts = legendItems("overview", "overview", shop).map((i) => i.text);
    expect(texts).toEqual(expect.arrayContaining(["park: free building land", "door: public", "people: how much other code uses it"]));
    // One row of windows stands for a round number of lines, and the legend says which.
    expect(texts.find((t) => t.startsWith("windows: "))).toMatch(/^windows: one row per \d+ lines?$/);
    // Gravel only where a type was removed; cars only with connections between projects.
    expect(texts).not.toContain("gravel: removed type");
    expect(texts.includes("cars: dependencies between projects")).toBe((shop.links?.length ?? 0) > 0);
    const razed: CityPackage = { ...shop, brownfields: new Float32Array([0, 0, 4, 4]) };
    expect(legendItems("overview", "overview", razed).map((i) => i.text)).toContain("gravel: removed type");
    // Building land without buildings shows none of it, and the relations lens names its own things.
    expect(legendItems("overview", "overview", { ...shop, stage: "site" }).map((i) => i.text)).not.toContain("door: public");
    expect(legendItems("relations", "network", shop).map((i) => i.text)).not.toContain("door: public");
    // A package without the scale still explains its windows.
    const plain: CityPackage = { ...shop };
    delete plain.metresPerLine;
    expect(legendItems("overview", "overview", plain).map((i) => i.text)).toContain("windows: one row per storey");
  });

  it("lists every kind of building of the city in the key, with a word, a meaning and a count", () => {
    const key = cityKey(shop);
    expect(key.map((s) => s.title)).toEqual(["Buildings", "Windows and doors", "Ground", "Life"]);
    const forms = key[0]!.entries.filter((e) => e.count !== undefined);
    let buildings = 0;
    for (let i = 0; i < shop.nodeCount; i++) if (shop.kind[i] === NodeKind.Building) buildings++;
    expect(forms.reduce((n, e) => n + e.count!, 0)).toBe(buildings);
    expect(forms.every((e) => e.count! > 0 && e.word.length > 0 && e.meaning.length > 0 && (e.look ?? "").length > 0)).toBe(true);
    expect(forms.map((e) => e.word)).toEqual(expect.arrayContaining(["office", "town hall", "framework"]));
    // Every entry says what is seen and what it means; a colour never stands alone.
    for (const section of key) for (const e of section.entries) expect(e.word.length > 0 && e.meaning.length > 0).toBe(true);
    const words = key.flatMap((s) => s.entries.map((e) => e.word));
    expect(words).toEqual(expect.arrayContaining(["windows", "park, meadow", "people", "pale details"]));
    expect(words).not.toContain("gravel");
    expect(cityKey({ ...shop, brownfields: new Float32Array([0, 0, 4, 4]) }).flatMap((s) => s.entries.map((e) => e.word))).toContain("gravel");
    // Without a city the key lists all kinds of buildings, without counts.
    const empty = cityKey(null);
    expect(empty[0]!.entries).toHaveLength(BUILDING_FORMS.length);
    expect(empty[0]!.entries.every((e) => e.count === undefined)).toBe(true);
  });

  it("names the public services by their own word and says what they look like", () => {
    const police = cityKey(null)[0]!.entries.find((e) => e.word === "police station")!;
    expect(police.meaning).toContain("security and access");
    expect(police.look).toBe("blue light on the roof, chequered band, patrol car in front");
    // Every kind of building has its own look in the key; none is a stand-in any more.
    for (const entry of cityKey(null)[0]!.entries) expect(entry.look).not.toContain("for now");
    expect(cityKey(null)[0]!.entries.find((e) => e.word === "customs gate")!.look).toBe("archway with a barrier, battlements on the roof");
    expect(lookOfForm(BuildingForm.Warehouse, "roller door")).toBe("roller door");
    // A form of a newer layout, which the renderer draws as an office, still says so.
    expect(lookOfForm(17, "something new")).toBe("drawn as an office for now");
    // A city with a police station counts it under its own word, not as an office.
    const b = Array.from(shop.kind).findIndex((k) => k === NodeKind.Building);
    const form = new Uint8Array(shop.form!);
    form[b] = BuildingForm.Police;
    const entries = cityKey({ ...shop, form })[0]!.entries;
    expect(entries.find((e) => e.word === "police station")!.count).toBe(1);
    expect(entries.filter((e) => e.count !== undefined).reduce((n, e) => n + e.count!, 0)).toBe(Array.from(shop.kind).filter((k) => k === NodeKind.Building).length);
  });

  it("writes a question with the symbol in it", () => {
    expect(askText("Shop.Billing.InvoiceService", "type", "Shop.Core › Billing")).toBe("In CodeCivitas I selected the type Shop.Billing.InvoiceService (Shop.Core › Billing). ");
  });
});
