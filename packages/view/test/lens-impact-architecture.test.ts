import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  architectureOf,
  ArchitectureBit,
  buildCity,
  cityGraph,
  decodeCity,
  encodeCity,
  ImpactBit,
  impactOf,
  NodeKind,
  type CityPackage,
  type Model,
} from "@codecivitas/core";
import {
  cityCountText,
  DEFAULT_IMPACT_FILTER,
  IMPACT_COLORS,
  impactCard,
  impactChips,
  impactFor,
  impactHover,
  impactKey,
  impactKinds,
  impactLegendLine,
  impactList,
  impactRowCount,
  impactSelectionCard,
  paintImpact,
  toggleImpactList,
} from "../src/app/impact.js";
import {
  ARCHITECTURE_ARCS_MAX,
  ARCHITECTURE_COLORS,
  architectureCard,
  architectureChips,
  architectureClean,
  architectureHover,
  architectureKey,
  architectureLegendLine,
  architectureList,
  architectureSelectionCard,
  architectureSwitches,
  cutText,
  DEFAULT_ARCHITECTURE_FILTER,
  KNOT_SIZE,
  paintArchitecture,
  ringRelations,
} from "../src/app/architecture.js";
import { ArchitectureSource, architectureInput, type WorkerLike } from "../src/app/architecture-source.js";
import { architectureKnown, architectureOfInput, typeCycleSizes } from "@codecivitas/core";
import { NodeState } from "../src/render/types.js";
import { DRAWN_LENSES, lensInfo } from "../src/ui/cockpit.js";
import { makeModel, tid } from "../../core/test/model-builder.js";
import { sampleCity } from "./helpers.js";

const shopModel = () => JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;
/** As the window gets it: encoded by the server, decoded here. */
const asWindow = (city: CityPackage) => decodeCity(JSON.parse(JSON.stringify(encodeCity(city))));
const shop = asWindow(buildCity(shopModel()).city);
const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const CONTROLLER = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";
const TESTS = "t:Shop.Core.Tests|Shop.Core.Tests.InvoiceServiceTests";
const nodeOf = (city: CityPackage, id: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (city.strings[city.idRef[i]!] === id) return i;
  throw new Error(`no node ${id}`);
};
const label = (city: CityPackage) => (id: string) => city.strings[city.labelRef[nodeOf(city, id)]!]!;

/** A chain with tests and an uncertain branch: Core.A ← Core.B ← Web.C ← Web.D, Tests.T → Core.A, Web.U ⇠ Core.A. */
function chain(): CityPackage {
  return asWindow(
    buildCity(
      makeModel(
        [{ name: "Core" }, { name: "Web" }, { name: "Core.Tests", isTest: true }],
        [
          { project: "Core", ns: "Core", name: "A" },
          { project: "Core", ns: "Core", name: "B" },
          { project: "Web", ns: "Web", name: "C" },
          { project: "Web", ns: "Web", name: "D" },
          { project: "Web", ns: "Web", name: "U" },
          { project: "Web", ns: "Web", name: "Lone" },
          { project: "Core.Tests", ns: "Core.Tests", name: "T" },
        ],
        [
          ["Core|Core.B", "Core|Core.A", "call", 2],
          ["Web|Web.C", "Core|Core.B", "use", 1],
          ["Web|Web.D", "Web|Web.C", "inherit", 1],
          ["Core.Tests|Core.Tests.T", "Core|Core.A", "call", 3],
          ["Web|Web.U", "Core|Core.A", "inject", 1, true],
        ],
      ),
    ).city,
  );
}

describe("lens Impact in the window", () => {
  const city = chain();
  const at = (ref: string) => nodeOf(city, tid(ref));
  const r = impactFor(city, [tid("Core|Core.A")], null)!;

  it("computes from the relations the package carries, kept per selection and kinds", () => {
    expect(r.available).toBe(true);
    expect(impactFor(city, [tid("Core|Core.A")], null)).toBe(r);
    expect(impactFor(city, [tid("Core|Core.A")], ["call"])).not.toBe(r);
    expect(impactKinds(["call", "use", "inherit", "inject", "event"])).toBeNull();
    expect(impactKinds(["use", "call"])).toEqual(["call", "use"]);
    expect(impactKinds([])).toBeNull();
  });

  it("paints the selection, the stages lighter the nearer, tests dotted and the uncertain hatched; the rest dimmed", () => {
    const p = paintImpact(city, r);
    expect(p.daylight).toBe("dusk");
    expect(p.strongest).toBe(true);
    const color = (ref: string) => p.palette![p.colors![at(ref)]!];
    expect(color("Core|Core.A")).toBe(IMPACT_COLORS.stages[0]);
    expect(color("Core|Core.B")).toBe(IMPACT_COLORS.stages[1]);
    expect(color("Web|Web.C")).toBe(IMPACT_COLORS.stages[2]);
    expect(color("Web|Web.D")).toBe(IMPACT_COLORS.stages[3]);
    expect(color("Core.Tests|Core.Tests.T")).toBe(IMPACT_COLORS.tests[1]);
    expect(p.states![at("Core|Core.B")]).toBe(NodeState.Highlighted);
    expect(p.states![at("Core.Tests|Core.Tests.T")]).toBe(NodeState.Highlighted | NodeState.Dotted);
    expect(p.states![at("Web|Web.U")]).toBe(NodeState.Highlighted | NodeState.Hatched);
    expect(p.states![at("Web|Web.Lone")]).toBe(NodeState.Dimmed);
    // Not wide: distance 3 still glows. The palette rises: the selection is its last entry.
    expect(r.wide).toBe(false);
    expect(p.states![at("Web|Web.D")]).toBe(NodeState.Highlighted);
    expect(p.palette!.at(-1)).toBe(IMPACT_COLORS.stages[0]);
    // Plates keep the colours of the package.
    expect(p.colors![city.parent[at("Core|Core.A")]!]).toBe(city.color[city.parent[at("Core|Core.A")]!]);
    // The same result and filter: the same paint (the renderer is not handed new arrays).
    expect(paintImpact(city, r)).toBe(p);
  });

  it("lets distance 3 or more recede when the impact is wide, and names the carriers and the cities", () => {
    const s = asWindow(sampleCity("S"));
    let hub = -1;
    for (let i = 0, most = 0; i < s.nodeCount; i++) if (s.kind[i] === NodeKind.Building && s.fanIn![i]! > most && s.fanIn![i]! < 15) [hub, most] = [i, s.fanIn![i]!];
    const wide = impactFor(s, [s.strings[s.idRef[hub]!]!], null)!;
    expect(wide.wide).toBe(true);
    const p = paintImpact(s, wide);
    let far = 0;
    let receding = 0;
    for (let i = 0; i < s.nodeCount; i++) {
      if (s.kind[i] !== NodeKind.Building || wide.stage[i] !== 3 || wide.bits[i]! & (ImpactBit.Uncertain | ImpactBit.Test)) continue;
      far++;
      if (p.states![i] === 0) receding++;
    }
    expect(far).toBeGreaterThan(0);
    expect(receding).toBe(far);
    expect(p.labels.some((l) => l.text.includes("used by"))).toBe(true);
    expect(p.labels.some((l) => /\d+ \(\d+ direct\)$|\d+ direct$|\d+$/.test(l.text) && s.kind[l.node] === NodeKind.City)).toBe(true);
    expect(impactLegendLine(s, wide)[3]!.text).toMatch(/\(receding\)$/);
    expect(impactKey(s, wide).notes.some((n) => n.startsWith("A wide impact"))).toBe(true);
  });

  it("stays in the dusk without a selection and asks for one; in daylight without relations", () => {
    const none = impactFor(city, [], null)!;
    const p = paintImpact(city, none);
    expect(p.daylight).toBe("dusk");
    expect(p.states!.every((s) => s === 0)).toBe(true);
    expect(impactChips(city, [], none, DEFAULT_IMPACT_FILTER, label(city))).toEqual([{ text: "Select a type, district or city", title: expect.any(String) }]);
    expect(impactLegendLine(city, none)[0]!.text).toMatch(/^select a type/);
    const { relations: _relations, ...older } = buildCity(shopModel()).city;
    const bare = asWindow(older);
    const nothing = impactFor(bare, [SERVICE], null)!;
    expect(nothing.available).toBe(false);
    expect(paintImpact(bare, nothing).daylight).toBe("day");
    expect(impactLegendLine(bare, nothing)[0]!.text).toMatch(/not in this city package/);
    expect(impactChips(bare, [SERVICE], nothing, DEFAULT_IMPACT_FILTER, label(bare))[0]!.text).toBe("relations not known");
  });

  it("says in the filter bar what it shows, every part removable", () => {
    const chips = impactChips(city, [tid("Core|Core.A")], r, DEFAULT_IMPACT_FILTER, label(city));
    expect(chips.map((c) => c.text)).toEqual(["A", "4 types in 2 cities", "1 type in test projects", "uncertain (1)"]);
    expect(chips[0]!.remove).toEqual({ select: [] });
    expect(chips[2]!.remove).toEqual({ filter: { tests: false, uncertain: true } });
    const hidden = impactChips(city, [tid("Core|Core.A")], r, { tests: false, uncertain: false }, label(city));
    expect(hidden.map((c) => c.text)).toEqual(["A", "4 types in 2 cities", "test projects hidden", "uncertain hidden"]);
    const calls = impactFor(city, [tid("Core|Core.A")], ["call"])!;
    const kinds = impactChips(city, [tid("Core|Core.A")], calls, DEFAULT_IMPACT_FILTER, label(city)).at(-1)!;
    expect(kinds).toMatchObject({ text: "only calls", remove: { kinds: null } });
  });

  it("hides tests and the uncertain on request: dimmed, out of the list", () => {
    const p = paintImpact(city, r, { tests: false, uncertain: false });
    expect(p.states![at("Core.Tests|Core.Tests.T")]).toBe(NodeState.Dimmed);
    expect(p.states![at("Web|Web.U")]).toBe(NodeState.Dimmed);
    expect(impactRowCount(r)).toBe(5);
    expect(impactRowCount(r, { tests: false, uncertain: false })).toBe(3);
    const list = impactList(city, r, { tests: false, uncertain: true })!;
    expect(list.rows.map((row) => row.cells.name)).toEqual(["B", "U", "C", "D"]);
    expect(toggleImpactList(DEFAULT_IMPACT_FILTER, "impact:tests")).toEqual({ tests: false, uncertain: true });
  });

  it("lists the dependents nearest first with distance, test and uncertain", () => {
    const list = impactList(city, r)!;
    expect(list.columns.map((c) => c.key)).toEqual(["name", "distance", "test", "uncertain", "where"]);
    expect(list.rows.map((row) => [row.cells.name, row.cells.distance, row.cells.test, row.cells.uncertain])).toEqual([
      ["B", 1, "", ""],
      ["T", 1, "in a test project", ""],
      ["U", 1, "", "uncertain"],
      ["C", 2, "", ""],
      ["D", 3, "", ""],
    ]);
    expect(list.rows[0]!.shown!.distance).toBe("1 · direct");
    expect(impactList(city, r)).toBe(list);
    expect(list.footer).toMatch(/approximation/);
  });

  it("has a legend with every stage, tests and the uncertain, and the limits always", () => {
    const key = impactKey(city, r);
    expect(key.rows.map((row) => [row.label, row.count])).toEqual([
      ["selection", 1],
      ["direct", 2],
      ["distance 2", 1],
      ["distance 3 or more", 1],
      ["in test projects", 1],
      ["only through uncertain relations", 1],
    ]);
    expect(key.rows.find((row) => row.label === "in test projects")!.swatch).toBe("dots");
    expect(key.rows.find((row) => row.label.startsWith("only through"))!.swatch).toBe("hatch-fill");
    expect(key.notes.some((n) => n.startsWith("An approximation over type relations"))).toBe(true);
    const line = impactLegendLine(city, r).map((i) => i.text);
    expect(line).toEqual(["selection", "direct 2", "distance 2 1", "3 or more 1", "in test projects 1", "uncertain only 1", "an approximation over type relations"]);
    // A small impact ends early: no empty stages; nothing at all says so.
    const near = impactFor(city, [tid("Web|Web.C")], null)!;
    expect(impactLegendLine(city, near).map((i) => i.text)).toEqual(["selection", "direct 1", "an approximation over type relations"]);
    expect(impactLegendLine(city, impactFor(city, [tid("Web|Web.Lone")], null)!).map((i) => i.text)).toEqual(["selection", "nothing depends on it"]);
  });

  it("says the distance on the card and under the pointer", () => {
    expect(impactHover(city, r, at("Web|Web.C"))).toBe("distance 2");
    expect(impactHover(city, r, at("Core.Tests|Core.Tests.T"))).toBe("direct · in a test project");
    expect(impactHover(city, r, at("Web|Web.U"))).toBe("direct · only through uncertain relations");
    expect(impactHover(city, r, at("Core|Core.A"))).toBe("selection");
    expect(impactHover(city, r, at("Web|Web.Lone"))).toBe("not affected");
    expect(impactCard(city, r, at("Core|Core.A"))![0]).toBe("Impact: 4 types in 2 cities, 1 type in test projects");
    expect(impactCard(city, r, at("Web|Web.D"))).toEqual(["At distance 3 from the selection."]);
    expect(impactCard(city, r, at("Web|Web.U"))![1]).toMatch(/^Only through relations the provider marks uncertain/);
    const web = nodeOf(city, "p:Web");
    expect(impactCard(city, r, web)).toEqual(["3 types here depend on the selection (1 direct).", "1 only through uncertain relations."]);
    const g = r.cities.find((c) => c.node === web)!;
    expect(cityCountText(city, g)).toBe("Web 3 (1 direct)");
  });

  it("answers the window as the server answers look: the shop, decoded", () => {
    const server = buildCity(shopModel()).city;
    const a = impactOf(server, [SERVICE]);
    const b = impactFor(shop, [SERVICE], null)!;
    expect(Array.from(b.stage)).toEqual(Array.from(a.stage));
    expect(b.stage[nodeOf(shop, CONTROLLER)]).toBe(1);
    expect(b.bits[nodeOf(shop, TESTS)]! & ImpactBit.Test).toBeTruthy();
  });
});

/** Cycles: A ⇄ B with a direction, C ⇄ D without, a ring of 55 (a knot), districts and cities in rings. */
function rings(): CityPackage {
  const types = [
    { project: "App", ns: "App.One", name: "A" },
    { project: "App", ns: "App.One", name: "B" },
    { project: "App", ns: "App.One", name: "X" },
    { project: "App", ns: "App.One", name: "Y" },
    { project: "App", ns: "App.Two", name: "C" },
    { project: "App", ns: "App.Two", name: "D" },
    { project: "App", ns: "App.Two", name: "Outer" },
    { project: "App", ns: "App.Two", name: "Inner", outer: "Outer" },
    { project: "Lib", ns: "Lib", name: "L" },
    { project: "Lib", ns: "Lib", name: "M" },
  ];
  const edges: [string, string, ("use" | "call")?, number?][] = [
    ["App|App.One.A", "App|App.One.B", "use", 20],
    ["App|App.One.B", "App|App.One.A", "use", 1],
    ["App|App.Two.C", "App|App.Two.D", "call", 3],
    ["App|App.Two.D", "App|App.Two.C", "call", 3],
    // The districts One and Two use each other.
    ["App|App.One.X", "App|App.Two.Outer", "use", 2],
    ["App|App.Two.Inner", "App|App.One.Y", "use", 2],
    // The cities App and Lib too.
    ["App|App.One.A", "Lib|Lib.L", "use", 5],
    ["Lib|Lib.M", "App|App.Two.C", "use", 5],
  ];
  for (let i = 0; i < 55; i++) {
    types.push({ project: "Lib", ns: "Lib.Knot", name: `K${i}` });
    edges.push([`Lib|Lib.Knot.K${i}`, `Lib|Lib.Knot.K${(i + 1) % 55}`, "use", 1]);
    edges.push([`Lib|Lib.Knot.K${(i + 1) % 55}`, `Lib|Lib.Knot.K${i}`, "use", 1]);
  }
  return asWindow(buildCity(makeModel([{ name: "App" }, { name: "Lib" }], types, edges)).city);
}

describe("lens Architecture in the window", () => {
  const city = rings();
  const at = (ref: string) => nodeOf(city, tid(ref));
  const r = architectureOf(city)!;

  it("finds the cycles in the window, from the relations the package carries", () => {
    expect(r.available).toBe(true);
    expect(r.types.cycles.map((c) => c.members.length)).toEqual([55, 2, 2, ...r.types.cycles.slice(3).map((c) => c.members.length)]);
    expect(r.cities.cycles).toHaveLength(1);
    expect(r.districts.cycles.length).toBeGreaterThan(0);
  });

  it("draws small cycles as glowing rings with the cut dashed, a knot hatched and named", () => {
    const p = paintArchitecture(city, r, cityGraph(city));
    expect(p.daylight).toBe("dusk");
    const color = (n: number) => p.palette![p.colors![n]!];
    expect(color(at("App|App.One.A"))).toBe(ARCHITECTURE_COLORS.ring);
    expect(p.states![at("App|App.One.A")]).toBe(NodeState.Highlighted);
    const knot = at("Lib|Lib.Knot.K7");
    expect(color(knot)).toBe(ARCHITECTURE_COLORS.knot);
    expect(p.states![knot]).toBe(NodeState.Hatched);
    expect(p.labels.some((l) => l.text === `knot of 55 types · no single weak point`)).toBe(true);
    // A ⇄ B: two arcs, the closing one (B → A, 1 place) dashed and lighter with the scissors.
    const ab = p.arcs.filter((a) => [at("App|App.One.A"), at("App|App.One.B")].includes(a.from) && [at("App|App.One.A"), at("App|App.One.B")].includes(a.to));
    expect(ab).toHaveLength(2);
    const cut = ab.find((a) => a.from === at("App|App.One.B"))!;
    expect(cut.arc.uncertain).toBe(true);
    expect(cut.color).toBe(ARCHITECTURE_COLORS.cut);
    expect(p.labels.find((l) => l.node === at("App|App.One.B"))!.text).toBe("✂ B → A · 1 place");
    expect(cutText(city, { from: at("App|App.One.B"), to: at("App|App.One.A"), weight: 2 })).toBe("✂ B → A · 2 places");
    expect(p.arcs.length).toBeLessThanOrEqual(ARCHITECTURE_ARCS_MAX);
    // Districts and cities in rings: frames on the ground.
    expect(p.marks.length).toBeGreaterThan(0);
    expect(p.marks.every((m) => m.color === ARCHITECTURE_COLORS.ring)).toBe(true);
    // The same result and filter: the same paint.
    expect(paintArchitecture(city, r, cityGraph(city))).toBe(p);
  });

  it("hides each finding on request, and shows the cycles of the selection", () => {
    const off = paintArchitecture(city, r, cityGraph(city), { ...DEFAULT_ARCHITECTURE_FILTER, types: false, districts: false, cities: false });
    expect(off.states![at("App|App.One.A")]).toBe(NodeState.Dimmed);
    expect(off.marks).toEqual([]);
    expect(off.arcs).toEqual([]);
    const chips = architectureChips(city, r, DEFAULT_ARCHITECTURE_FILTER);
    expect(chips.map((c) => c.text)).toEqual(["3 cycles of types", "1 of districts", "1 of cities", "0 against the flow"]);
    expect(chips[0]!.without).toEqual({ ...DEFAULT_ARCHITECTURE_FILTER, types: false });
    // None against the flow: the chip only says it was checked; the legend line leaves it out.
    expect(chips[3]!.without).toBeUndefined();
    expect(architectureLegendLine(city, r).some((i) => i.text.startsWith("against the flow"))).toBe(false);
    expect(architectureChips(city, r, { ...DEFAULT_ARCHITECTURE_FILTER, types: false })[0]!.text).toBe("cycles of types hidden");
    expect(architectureSwitches(r, DEFAULT_ARCHITECTURE_FILTER).map((s) => s.label)).toEqual(["Cycles of types", "Cycles of districts", "Cycles of cities", "Against the flow", "With tests and generated code"]);
  });

  it("names the cycle on the card and under the pointer", () => {
    expect(architectureCard(city, r, at("App|App.One.A"))).toEqual(["In a cycle of 2 types: A, B.", "Weakest closing relation: B → A (1 place)."]);
    expect(architectureCard(city, r, at("App|App.Two.C"))).toEqual(["In a cycle of 2 types: C, D.", "No single weak point: the closing relations carry 50 % of its weight."]);
    expect(architectureCard(city, r, at("Lib|Lib.Knot.K3"))![0]).toBe("In a knot of 55 types.");
    expect(architectureHover(city, r, at("Lib|Lib.Knot.K3"))).toBe(`knot of 55`);
    expect(architectureHover(city, r, at("App|App.One.B"))).toBe("cycle of 2");
    // The nested type shows the finding of its outer type.
    expect(r.bits[at("App|App.Two.Inner")]! & ArchitectureBit.InCycle).toBe(r.bits[at("App|App.Two.Outer")]! & ArchitectureBit.InCycle);
  });

  it("lists every cycle with its weakest cut; a row selects its members", () => {
    const list = architectureList(city, r)!;
    expect(list.rows[0]!.cells).toMatchObject({ level: "types", size: 55, kind: "knot" });
    const ab = list.rows.find((row) => row.cells.cut === "B → A")!;
    expect(ab.cells).toMatchObject({ size: 2, kind: "with a direction", weight: 1 });
    expect(ab.members).toEqual([at("App|App.One.A"), at("App|App.One.B")].sort((x, y) => x - y));
    expect(list.rows.some((row) => row.cells.level === "cities")).toBe(true);
  });

  it("has a legend with the knot apart and the rule of the cut", () => {
    const key = architectureKey(city, r);
    // One count of cycles in chip, legend and key: the knot is one of them.
    expect(key.rows.find((row) => row.label === "of them knots")).toMatchObject({ swatch: "hatch-fill", count: 1, detail: "55 types" });
    expect(key.rows.find((row) => row.label === "cycles of types")).toMatchObject({ count: r.types.cycles.length });
    expect(architectureChips(city, r, DEFAULT_ARCHITECTURE_FILTER)[0]!.text).toBe(`${r.types.cycles.length} cycles of types`);
    expect(architectureLegendLine(city, r).map((i) => i.text)[0]).toBe(`cycles ${r.types.cycles.length}`);
    expect(key.notes.some((n) => n.startsWith("Nested types count as their outer type"))).toBe(true);
    expect(architectureLegendLine(city, r).map((i) => i.text)[1]).toBe(`1 of them a knot (55 types)`);
    expect(KNOT_SIZE).toBe(50);
  });

  it("says 'finding cycles' while pending and stays in daylight without relations", () => {
    expect(paintArchitecture(city, "pending", null).daylight).toBe("dusk");
    expect(architectureLegendLine(city, "pending")[0]!.text).toBe("finding cycles …");
    expect(architectureChips(city, "pending", DEFAULT_ARCHITECTURE_FILTER)[0]!.text).toBe("finding cycles …");
    const { relations: _relations, ...older } = buildCity(shopModel()).city;
    const bare = asWindow(older);
    const none = architectureOf(bare)!;
    expect(paintArchitecture(bare, none, null).daylight).toBe("day");
    expect(architectureKey(bare, none).notes[0]).toMatch(/not in this city package/);
  });

  it("finds rings among the relations of members, nested types as their outer type", () => {
    const g = cityGraph(city)!;
    const rel = ringRelations(g, [at("App|App.One.A"), at("App|App.One.B")]);
    expect(rel.map((x) => [x.from, x.to, x.locations])).toEqual([
      [at("App|App.One.A"), at("App|App.One.B"), 20],
      [at("App|App.One.B"), at("App|App.One.A"), 1],
    ]);
  });
});

describe("lens Architecture: layers and the sample", () => {
  // The tangled sample: one knot of many cities and relations against the layers outside cycles.
  const s = asWindow(sampleCity("S", 7, "tangled"));
  const r = architectureOf(s)!;
  it("glows where a lower layer depends on a higher one, the target dotted, examples as arcs with the pair", () => {
    expect(r.layerTotals.relations).toBeGreaterThan(0);
    const p = paintArchitecture(s, r, cityGraph(s));
    let from = -1;
    let to = -1;
    for (let i = 0; i < s.nodeCount; i++) {
      const b = r.bits[i]!;
      if (from < 0 && b & ArchitectureBit.AgainstFrom && !(b & ArchitectureBit.InCycle)) from = i;
      if (to < 0 && b & ArchitectureBit.AgainstTo && !(b & (ArchitectureBit.InCycle | ArchitectureBit.AgainstFrom))) to = i;
    }
    expect(p.palette![p.colors![from]!]).toBe(ARCHITECTURE_COLORS.warn);
    expect(p.states![from]).toBe(NodeState.Highlighted);
    expect(p.states![to]).toBe(NodeState.Highlighted | NodeState.Dotted);
    expect(p.labels.some((l) => / → /.test(l.text) && !l.text.startsWith("✂"))).toBe(true);
    expect(p.arcs.some((a) => a.color === ARCHITECTURE_COLORS.flow)).toBe(true);
    expect(architectureList(s, r)!.sections!.map((x) => x.title.split(" ·")[0])).toEqual(["Against the layers", "Between cities against the flow"]);
    expect(architectureCard(s, r, from)!.some((l) => l.startsWith("Against the layers:"))).toBe(true);
    // A cycle of many cities is named, not framed city by city.
    expect(r.cities.cycles[0]!.members.length).toBeGreaterThan(5);
    expect(p.labels.some((l) => /^cycle of \d+ cities$/.test(l.text))).toBe(true);
  });
});

describe("lens Architecture beside the city (architecture-source)", () => {
  const city = rings();
  const expected = architectureOf(city)!;

  it("computes a small package on the main thread without starting a worker", async () => {
    let spawned = 0;
    let ready = 0;
    const source = new ArchitectureSource(() => ready++, () => (spawned++, null));
    source.prepare(city);
    expect(source.get(city)).toBe("pending");
    await new Promise((f) => setTimeout(f, 5));
    expect(ready).toBe(1);
    expect(spawned).toBe(0);
  });

  it("computes on the main thread a turn later without a worker", async () => {
    let ready = 0;
    const source = new ArchitectureSource(() => ready++);
    expect(source.get(city)).toBe("pending");
    expect(source.busy).toBe(true);
    await new Promise((f) => setTimeout(f, 5));
    expect(ready).toBe(1);
    const r = source.get(city) as Exclude<ReturnType<typeof source.get>, "pending" | null>;
    expect(r.types.cycles.length).toBe(expected.types.cycles.length);
    expect(source.lastMs).not.toBeNull();
    expect(source.get(null)).toBeNull();
  });

  it("computes again for another layer direction, and hands it to the worker", async () => {
    let ready = 0;
    const source = new ArchitectureSource(() => ready++);
    source.get(city);
    await new Promise((f) => setTimeout(f, 5));
    expect((source.get(city) as { layerStyle: string }).layerStyle).toBe("auto");
    expect(source.get(city, "clean")).toBe("pending");
    expect(source.peek(city, "auto")).toBeNull();
    await new Promise((f) => setTimeout(f, 5));
    expect(ready).toBe(2);
    expect((source.get(city, "clean") as { layerStyle: string }).layerStyle).toBe("clean");
    const posted: unknown[] = [];
    const worker: WorkerLike = { postMessage: (m) => posted.push(m), onmessage: null, onerror: null, terminate: () => {} };
    const big = new ArchitectureSource(() => {}, () => worker, undefined, 1);
    big.get(city, "classic");
    expect((posted[0] as { city: { layerStyle?: string } }).city.layerStyle).toBe("classic");
  });

  it("hands a worker the slim package and takes its answer; a failing worker falls back", async () => {
    const posted: unknown[] = [];
    const worker: WorkerLike = { postMessage: (m) => posted.push(m), onmessage: null, onerror: null, terminate: () => {} };
    let ready = 0;
    let spawned = 0;
    const source = new ArchitectureSource(() => ready++, () => (spawned++, worker), undefined, 1);
    // A package arriving starts the worker before the lens is chosen.
    source.prepare(city);
    expect(spawned).toBe(1);
    expect(posted).toEqual([]);
    expect(source.get(city)).toBe("pending");
    expect(spawned).toBe(1);
    const request = posted[0] as { id: number; city: ReturnType<typeof architectureInput> };
    expect(Object.keys(request.city).sort()).toEqual(["flags", "kind", "nodeCount", "parent", "relations", "schema", "source", "stage", "subtreeEnd"].sort());
    // What the worker computes (core, as the model worker of the server) is what the main thread and look compute.
    const computed = architectureOfInput(request.city)!;
    const answer = computed.result;
    expect(answer.types.cycles.map((c) => c.members)).toEqual(expected.types.cycles.map((c) => c.members));
    expect(answer.types.cycles.map((c) => c.cuts)).toEqual(expected.types.cycles.map((c) => c.cuts));
    expect(answer).toEqual(expected);
    expect(computed.cycleSizes).toEqual(typeCycleSizes(city));
    worker.onmessage!({ data: { id: request.id, ...computed } });
    expect(ready).toBe(1);
    // The findings the main thread had for this package already stay: one result per package.
    expect(source.get(city)).toBe(expected);
    // Another package: the worker fails, the main thread takes over.
    const other = chain();
    expect(source.get(other)).toBe("pending");
    worker.onerror!(new Error("boom"));
    await new Promise((f) => setTimeout(f, 5));
    expect(ready).toBe(2);
    expect(source.get(other)).not.toBe("pending");
  });

  it("remembers the answer of the worker for the package: the lens Impact takes its cycle sizes, nothing is computed twice", () => {
    const posted: unknown[] = [];
    const worker: WorkerLike = { postMessage: (m) => posted.push(m), onmessage: null, onerror: null, terminate: () => {} };
    const fresh = decodeCity(encodeCity(rings()));
    const source = new ArchitectureSource(() => {}, () => worker, undefined, 1);
    expect(source.get(fresh)).toBe("pending");
    expect(architectureKnown(fresh)).toBe(false);
    const request = posted[0] as { id: number; city: ReturnType<typeof architectureInput> };
    const computed = architectureOfInput(request.city)!;
    worker.onmessage!({ data: { id: request.id, ...computed } });
    expect(architectureKnown(fresh)).toBe(true);
    expect(source.get(fresh)).toBe(computed.result);
    expect(architectureOf(fresh)).toBe(computed.result);
    expect(typeCycleSizes(fresh)).toBe(computed.cycleSizes);
    // The same findings as on the main thread, node for node.
    expect(computed.result).toEqual(architectureOf(rings()));
  });
});

describe("the lenses Impact and Architecture in the catalog", () => {
  it("are drawn, with their question and key", () => {
    expect(DRAWN_LENSES).toContain("impact");
    expect(DRAWN_LENSES).toContain("architecture");
    expect(lensInfo("impact")).toMatchObject({ name: "Impact", key: "6" });
    expect(lensInfo("architecture")).toMatchObject({ name: "Architecture", key: "7" });
  });
});

describe("the card of a selection of several", () => {
  it("gives the impact of all together, and the cycle when all lie in one", () => {
    const city = chain();
    const both = [tid("Core|Core.A"), tid("Web|Web.C")];
    const r = impactFor(city, both, null)!;
    expect(impactSelectionCard(city, r)).toEqual(impactCard(city, r, nodeOf(city, both[0]!)));
    expect(impactSelectionCard(city, impactFor(city, [], null))).toBeNull();
    const ring = rings();
    const a = architectureOf(ring)!;
    const at = (ref: string) => nodeOf(ring, tid(ref));
    expect(architectureSelectionCard(ring, a, [at("App|App.One.A"), at("App|App.One.B")])).toEqual(architectureCard(ring, a, at("App|App.One.A")));
    expect(architectureSelectionCard(ring, a, [at("App|App.One.A"), at("App|App.Two.C")])).toBeNull();
    expect(architectureSelectionCard(ring, "pending", [at("App|App.One.A"), at("App|App.One.B")])).toBeNull();
  });
});

describe("lens Architecture without a finding", () => {
  it("says so in one positive sentence and leaves the city in daylight", () => {
    const model = makeModel(
      [{ name: "App" }],
      [
        { project: "App", ns: "App", name: "A" },
        { project: "App", ns: "App", name: "B" },
      ],
      [["App|App.A", "App|App.B", "call", 2]],
    );
    const clean = asWindow(buildCity(model).city);
    const r = architectureOf(clean)!;
    expect(architectureClean(r)).toBe(true);
    expect(architectureClean("pending")).toBe(false);
    expect(paintArchitecture(clean, r, null).daylight).toBe("day");
    expect(architectureChips(clean, r, DEFAULT_ARCHITECTURE_FILTER)).toEqual([{ text: "No cycles, no breaches ✓", title: expect.stringMatching(/^Checked: cycles of types, districts and cities/) }]);
    expect(architectureLegendLine(clean, r)).toEqual([{ swatch: "none", text: "No cycles, no breaches ✓" }]);
    // A city with findings is not clean.
    expect(architectureClean(architectureOf(shop)!)).toBe(architectureOf(shop)!.types.cycles.length + architectureOf(shop)!.cityAgainst.length + architectureOf(shop)!.layerTotals.relations === 0);
  });
});
