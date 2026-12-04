import { describe, expect, it } from "vitest";
import {
  ABROAD_TEXT,
  AGAINST_FLOW_TEXT,
  cityCrossings,
  Crossing,
  CROSSING_TEXT,
  CrossingFlag,
  Flag,
  gateReason,
  isContainer,
  Landscape,
  landscapeAreas,
  LANDSCAPE_TEXT,
  NO_BRIDGE_TEXT,
  NodeKind,
  summarizeAbroad,
  summarizeLandscape,
  type CityAbroad,
  type CityPackage,
} from "@codecivitas/core";
import {
  ABROAD_VIEW,
  abroadProps,
  abroadSurfaces,
  abroadTags,
  abroadTargets,
  borderPost,
  containerLevels,
  drifts,
  fogBanks,
  packageColor,
  packageHeight,
} from "../src/render/abroad-view.js";
import { MeshBuild, meshBounds } from "../src/render/land-mesh.js";
import { Ground, notAnalysedCities, SurfaceFlag, SurfaceList } from "../src/render/landscape.js";
import { CONTAINER_COLORS, LAND_COLORS, WAREHOUSE_COLORS } from "../src/render/town-colors.js";
import { APPROXIMATE_TEXT, landColor, landKey, landLegend, splitLegend } from "../src/ui/land-key.js";
import { abroadSourceNote, landCard, landHover } from "../src/ui/land-text.js";
import { drawLandscape, drawWater, landBounds, minimapFrame, type MinimapPaint } from "../src/ui/minimap.js";
import { cityKey, legendItems } from "../src/ui/panels.js";
import { labelOf } from "../src/ui/places.js";
import { NodeState } from "../src/render/types.js";
import { gridCity, sampleCity } from "./helpers.js";

const S = sampleCity("S");
const A = S.abroad as CityAbroad;
/** The same city with other things abroad. */
const withAbroad = (change: (a: CityAbroad) => void): CityPackage => {
  const abroad = structuredClone(A);
  change(abroad);
  return { ...S, abroad };
};

describe("abroad: what is drawn", () => {
  it("gives every package a warehouse or a stack, by the rule of core, in a colour by its name", () => {
    expect(A.packages.length).toBeGreaterThan(5);
    for (const p of A.packages) {
      const list = isContainer(p) ? CONTAINER_COLORS : WAREHOUSE_COLORS;
      expect(list).toContainEqual(packageColor(p));
      expect(packageColor({ ...p, name: p.name.toUpperCase() })).toEqual(packageColor(p));
      if (isContainer(p)) expect(packageHeight(p)).toBe(ABROAD_VIEW.containerHeight * containerLevels(p));
      else expect(packageHeight(p)).toBeGreaterThan(ABROAD_VIEW.warehouseHeight);
    }
    expect([2, 3]).toContain(containerLevels({ name: "Any.Package" }));
    expect(drifts({ versions: ["1.0.0"] })).toBe(false);
    expect(drifts({ versions: ["1.0.0", "2.0.0"] })).toBe(true);
    // A larger lot carries a larger hall.
    const hall = A.packages.find((p) => !isContainer(p))!;
    expect(packageHeight({ ...hall, w: hall.w + 6, d: hall.d + 6 })).toBeGreaterThan(packageHeight(hall));
  });

  it("paints countries, plots, quay, lots and passes in this order, with what is wrong as a flag", () => {
    const list = new SurfaceList();
    abroadSurfaces(S, list);
    const s = list.finish();
    const kinds = Array.from({ length: s.count }, (_, k) => s.meta[k * 4]!);
    const plots = A.gates.filter((g) => g.plot).length;
    expect(kinds).toEqual([
      ...A.countries.map(() => Ground.Country),
      ...Array.from({ length: plots }, () => Ground.Plot),
      Ground.Quay,
      ...A.packages.map(() => Ground.Lot),
      ...A.gates.map(() => Ground.Pass),
    ]);
    const firstLot = A.countries.length + plots + 1;
    A.packages.forEach((p, k) => {
      expect(s.meta[(firstLot + k) * 4 + 2]).toBe(drifts(p) ? SurfaceFlag.Drift : 0);
      expect(s.extra[(firstLot + k) * 4 + 3]).toBe(isContainer(p) ? 1 : 0);
    });
    expect(A.packages.some(drifts)).toBe(true);
    const firstPass = firstLot + A.packages.length;
    A.gates.forEach((g, k) => {
      expect(s.meta[(firstPass + k) * 4 + 2]).toBe(g.closed ? SurfaceFlag.Closed : 0);
      // The barrier stands inside the pass.
      const length = g.side === "north" ? g.pass.d : g.pass.w;
      expect(s.meta[(firstPass + k) * 4 + 3]).toBeGreaterThan(0);
      expect(s.meta[(firstPass + k) * 4 + 3]).toBeLessThan(length);
    });
    expect(A.gates.some((g) => g.closed)).toBe(true);
    expect(A.gates.some((g) => !g.closed)).toBe(true);
    // A plot whose file is missing is marked, so the ground says it as well as the ruin.
    const missing = A.gates.filter((g) => g.plot).findIndex((g) => g.state === "missing");
    expect(missing).toBeGreaterThanOrEqual(0);
    expect(s.meta[(A.countries.length + missing) * 4 + 2]).toBe(SurfaceFlag.Missing);
    const empty = new SurfaceList();
    abroadSurfaces(gridCity().city, empty);
    expect(empty.count).toBe(0);
  });

  it("stands the border post in the gap of the mountains, facing out of the land", () => {
    for (const g of A.gates) {
      const post = borderPost(g);
      expect(post.x).toBeGreaterThanOrEqual(g.pass.x);
      expect(post.x).toBeLessThanOrEqual(g.pass.x + g.pass.w);
      expect(post.z).toBeGreaterThanOrEqual(g.pass.z);
      expect(post.z).toBeLessThanOrEqual(g.pass.z + g.pass.d);
      expect([post.ux, post.uz]).toEqual(g.side === "north" ? [0, -1] : [-1, 0]);
      // The barrier lies across the way.
      expect(post.ux * post.ax + post.uz * post.az).toBe(0);
    }
  });

  it("lays fog over the countries, behind closed crossings without a country and over projects that were not analysed", () => {
    const fog = fogBanks(S);
    const unresolved = A.gates.filter((g) => g.kind === "unresolved" && g.outer.length > 0).length;
    const dark = notAnalysedCities(S);
    expect(dark.length).toBeGreaterThan(0);
    expect(fog).toHaveLength(A.countries.length * ABROAD_VIEW.countryFog.length + unresolved * 2 + dark.length * ABROAD_VIEW.lotFog.length);
    // Fog inside the land belongs to its city, so a lens that hides the city takes the fog along.
    const owned = fog.filter((f) => f.owner >= 0);
    expect(new Set(owned.map((f) => f.owner))).toEqual(new Set(dark));
    for (const f of fog) {
      expect(f.strength).toBeGreaterThan(0);
      expect(f.strength).toBeLessThanOrEqual(1);
      expect(f.x1).toBeGreaterThan(f.x0);
    }
    // A country lies under its fog entirely.
    const c = A.countries[0]!;
    expect(fog[0]!.x0).toBeLessThan(c.x);
    expect(fog[0]!.z1).toBeGreaterThan(c.z + c.d);
    expect(fogBanks(gridCity().city)).toEqual([]);
  });

  it("builds halls, stacks, cities in fog and border posts as one mesh, the same every time", () => {
    const mesh = new MeshBuild();
    abroadProps(S, mesh);
    const built = mesh.finish();
    expect(built.index.length).toBeGreaterThan(A.packages.length * 36);
    const box = meshBounds(built);
    expect(box.height).toBeLessThanOrEqual(Math.max(ABROAD_VIEW.fogHouseMax, ...A.packages.map(packageHeight)) + 0.5);
    const again = new MeshBuild();
    abroadProps(S, again);
    expect(Array.from(again.finish().position)).toEqual(Array.from(built.position));
    // A closed crossing has more to show than an open one: the warning sign.
    const open = new MeshBuild();
    abroadProps(withAbroad((a) => a.gates.forEach((g) => (g.closed = false))), open);
    expect(open.finish().index.length).toBeLessThan(built.index.length);
    // A drifting package carries its mark.
    const calm = new MeshBuild();
    abroadProps(withAbroad((a) => a.packages.forEach((p) => (p.versions = p.versions.slice(0, 1)))), calm);
    expect(calm.finish().index.length).toBeLessThan(built.index.length);
    const none = new MeshBuild();
    abroadProps(gridCity().city, none);
    expect(none.finish().index.length).toBe(0);
  });

  it("names the countries and the crossings, and offers them to the pointer", () => {
    const tags = abroadTags(S);
    expect(tags.map((t) => t.text)).toEqual([...A.countries.map((c) => c.label), ...A.gates.map((g) => g.name)]);
    for (const t of tags) expect(t.anchor[1]).toBeGreaterThan(0);
    const targets = abroadTargets(S);
    expect(targets.filter((t) => t.feature.kind === "package")).toHaveLength(A.packages.length);
    expect(targets.filter((t) => t.feature.kind === "gate")).toHaveLength(A.gates.length + A.gates.filter((g) => g.plot).length);
    expect(targets.filter((t) => t.feature.kind === "country")).toHaveLength(A.countries.length);
    expect(targets.filter((t) => t.feature.kind === "harbour")).toHaveLength(1);
    // Ground only: a country and the harbour have no height, so what stands on them is met first.
    for (const t of targets) expect(t.height > 0).toBe(t.feature.kind === "package" || t.feature.kind === "gate");
    expect(abroadTargets(gridCity().city)).toEqual([]);
    expect(abroadTags(gridCity().city)).toEqual([]);
  });
});

describe("cards and signs of landscape and abroad", () => {
  it("says for a package who uses it, in which versions, and selects those cities", () => {
    const index = A.packages.findIndex(drifts);
    const p = A.packages[index]!;
    const card = landCard(S, { kind: "package", index })!;
    expect(card.title).toBe(p.name);
    expect(card.kind).toBe(`package · ${isContainer(p) ? ABROAD_TEXT.container.word : ABROAD_TEXT.warehouse.word}`);
    expect(card.select).toEqual(p.users);
    for (const node of card.select) expect(S.kind[node]).toBe(NodeKind.City);
    expect(card.lines[0]).toContain(labelOf(S, p.users[0]!));
    expect(card.lines.join("\n")).toContain(`versions ${p.versions.join(", ")}`);
    expect(card.warning).toBe("used in more than one version");
    const calm = A.packages.findIndex((q) => !drifts(q));
    expect(landCard(S, { kind: "package", index: calm })!.warning).toBeUndefined();
    expect(landHover(S, { kind: "package", index })).toBe(`${p.name} · ${card.kind}`);
    // Many users are not all listed.
    const crowded = withAbroad((a) => (a.packages[0]!.users = Array.from({ length: 9 }, (_, k) => a.packages[0]!.users[0]! + 0 * k)));
    expect(landCard(crowded, { kind: "package", index: 0 })!.lines[0]).toMatch(/used by 9 projects: .* and 3 more$/);
    expect(landCard(S, { kind: "package", index: 999 })).toBeNull();
  });

  it("gives the reason of a closed crossing first, and the state of the file of a project", () => {
    const closed = A.gates.findIndex((g) => g.closed && g.kind === "project");
    const g = A.gates[closed]!;
    const card = landCard(S, { kind: "gate", index: closed })!;
    expect(card.title).toBe(g.name);
    expect(card.kind).toBe(ABROAD_TEXT.closedGate.word);
    expect(card.warning).toBe(`closed: ${gateReason(g)}`);
    expect(card.lines[0]).toContain("its file: missing");
    expect(card.select).toEqual(g.users);
    const open = A.gates.findIndex((q) => !q.closed);
    const openCard = landCard(S, { kind: "gate", index: open })!;
    expect(openCard.kind).toBe(ABROAD_TEXT.gate.word);
    expect(openCard.warning).toBeUndefined();
    const loose = A.gates.findIndex((q) => q.kind === "unresolved");
    const looseCard = landCard(S, { kind: "gate", index: loose })!;
    expect(looseCard.lines[0]).toMatch(/that does not resolve$/);
    expect(looseCard.warning).toMatch(/^closed/);
    // Closed without a reason is still said.
    const mute = withAbroad((a) => {
      delete a.gates[closed]!.reason;
      delete a.gates[closed]!.message;
    });
    expect(landCard(mute, { kind: "gate", index: closed })!.warning).toBe("closed");
    expect(landHover(S, { kind: "gate", index: closed })).toBe(`${g.name} · ${ABROAD_TEXT.closedGate.word}`);
  });

  it("describes a road to the border, a country and the harbour", () => {
    const r = A.roads[0]!;
    const road = landCard(S, { kind: "borderRoad", index: 0 })!;
    expect(road.kind).toBe(ABROAD_TEXT.road.word);
    expect(road.title).toBe(`${labelOf(S, r.from)} → ${A.gates[r.gate]!.name}`);
    expect(road.select).toEqual([r.from]);
    const shut = A.roads.findIndex((q) => A.gates[q.gate]!.closed);
    expect(landCard(S, { kind: "borderRoad", index: shut })!.warning).toMatch(/^the crossing is closed/);
    const country = landCard(S, { kind: "country", index: 0 })!;
    expect(country.title).toBe(A.countries[0]!.label);
    expect(country.kind).toBe(ABROAD_TEXT.country.word);
    expect(country.lines.join("\n")).toContain(A.gates[A.countries[0]!.gates[0]!]!.name);
    expect(country.select.length).toBeGreaterThan(0);
    const harbour = landCard(S, { kind: "harbour" })!;
    const s = summarizeAbroad(S)!;
    expect(harbour.lines[0]).toContain(`${s.packages} packages`);
    expect(harbour.lines).toContain(`${s.drifting} in more than one version`);
    expect(harbour.select).toEqual([]);
    expect(landHover(S, { kind: "harbour" })).toMatch(/^Harbour · \d+ packages/);
    // Without abroad there is nothing to say about it.
    expect(landCard(gridCity().city, { kind: "harbour" })).toBeNull();
    expect(landCard(gridCity().city, { kind: "gate", index: 0 })).toBeNull();
  });

  it("says who depends on whom over a bridge, and what is wrong with it", () => {
    const crossings = cityCrossings(S);
    const against = crossings.findIndex((c) => c.flags & CrossingFlag.Against && c.kind === Crossing.Bridge);
    const c = crossings[against]!;
    const card = landCard(S, { kind: "crossing", index: against })!;
    expect(card.title).toBe(`${labelOf(S, c.from)} → ${labelOf(S, c.to)}`);
    expect(card.kind).toBe(CROSSING_TEXT[Crossing.Bridge].word);
    expect(card.warning).toBe(AGAINST_FLOW_TEXT);
    expect(card.lines[0]).toContain(`${c.locations} place`);
    expect(card.select).toEqual([c.from, c.to]);
    expect(landHover(S, { kind: "crossing", index: against })).toBe(`${card.title} · bridge, against the flow`);
    const calm = crossings.findIndex((q) => q.flags === 0 && q.kind === Crossing.Bridge);
    expect(landCard(S, { kind: "crossing", index: calm })!.warning).toBeUndefined();
    expect(landHover(S, { kind: "crossing", index: calm })).toMatch(/ · bridge$/);
    const foot = crossings.findIndex((q) => q.kind === Crossing.Footbridge);
    const footCard = landCard(S, { kind: "crossing", index: foot })!;
    expect(footCard.kind).toBe(CROSSING_TEXT[Crossing.Footbridge].word);
    expect(footCard.lines[0]).toContain("InternalsVisibleTo");
    const ferry = crossings.findIndex((q) => q.kind === Crossing.Ferry);
    expect(landCard(S, { kind: "crossing", index: ferry })!.lines.join("\n")).toContain("the only dependency between the two folders");
    // A cycle is the stronger statement.
    const cyc = { ...S, crossings: Uint32Array.from(S.crossings!) };
    cyc.crossings[against * 10 + 1] = CrossingFlag.Against | CrossingFlag.Cycle;
    expect(landCard(cyc, { kind: "crossing", index: against })!.warning).toMatch(/^inside a cycle/);
    expect(landCard(S, { kind: "crossing", index: 99999 })).toBeNull();
  });

  it("says that abroad is approximate where the references were read from the project files", () => {
    const rule = withAbroad((a) => {
      a.origin = "rule";
      a.by = "projectFiles";
    });
    const fact = withAbroad((a) => {
      a.origin = "fact";
    });
    expect(abroadSourceNote(rule)).toBe("read from the project files: approximate");
    const other = withAbroad((a) => {
      a.origin = "rule";
      a.by = "otherProvider";
    });
    expect(abroadSourceNote(other)).toBe("approximate, from otherProvider");
    expect(abroadSourceNote(fact)).toBeNull();
    expect(abroadSourceNote(gridCity().city)).toBeNull();
    expect(landCard(rule, { kind: "package", index: 0 })!.lines).toContain("read from the project files: approximate");
    expect(landCard(fact, { kind: "package", index: 0 })!.lines.join("\n")).not.toContain("approximate");
    expect(landLegend(rule).map((i) => i.text)).toContain("abroad: approximate");
    expect(landLegend(fact).map((i) => i.text)).not.toContain("abroad: approximate");
    const words = (c: CityPackage) => landKey(c).flatMap((s) => s.entries.map((e) => e.word));
    expect(words(rule)).toContain(splitLegend(APPROXIMATE_TEXT).word);
    expect(words(fact)).not.toContain("approximate");
  });
});

describe("legend and key of landscape and abroad", () => {
  it("splits the words of core into what is seen and what it means", () => {
    expect(splitLegend("forest: separate projects; the wider, the less they share")).toEqual({ word: "forest", meaning: "separate projects; the wider, the less they share" });
    expect(splitLegend("no colon")).toEqual({ word: "no colon", meaning: "" });
    expect(landColor("forest")).toBe(LAND_COLORS.forest.day);
    expect(landColor("forest", true)).toBe(LAND_COLORS.forest.night);
  });

  it("explains in the key what this city shows, in the words of core, with counts", () => {
    const sections = landKey(S);
    expect(sections.map((s) => s.title)).toEqual(["Landscape", "Roads and bridges", "Abroad"]);
    const [land, ways, abroad] = sections as [(typeof sections)[0], (typeof sections)[0], (typeof sections)[0]];
    const sum = summarizeLandscape(S);
    expect(land.entries.slice(0, 4).map((e) => e.word)).toEqual(["forest", "water", "mountains", "coast"]);
    expect(land.entries[0]!.meaning).toBe(splitLegend(LANDSCAPE_TEXT[Landscape.Forest].legend).meaning);
    // The harbour is drawn, so the coast no longer promises it for later.
    expect(land.entries[3]!.meaning).toBe("the way in for foreign code");
    expect(land.entries.map((e) => e.word)).toContain("fog over a city");
    const count = (word: string) => ways.entries.find((e) => e.word === word)?.count;
    expect(count("bridge")).toBe(sum.bridges);
    expect(count(splitLegend(CROSSING_TEXT[Crossing.Road].legend).word)).toBe(sum.roads);
    expect(count("ferry")).toBe(sum.ferries);
    expect(count(splitLegend(CROSSING_TEXT[Crossing.Footbridge].legend).word)).toBe(sum.footbridges);
    expect(count("against the flow")).toBe(sum.against);
    // The layered sample has a few city cycles; their ways get a word of their own.
    expect(sum.cycles).toBeGreaterThan(0);
    expect(ways.entries.map((e) => e.word)).toContain("inside a cycle");
    // Every crossing found its place, so a missing bridge is a statement.
    expect(sum.complete).toBe(true);
    expect(ways.entries[ways.entries.length - 1]).toEqual(splitLegend(NO_BRIDGE_TEXT));
    const a = summarizeAbroad(S)!;
    const of = (word: string) => abroad.entries.find((e) => e.word === word);
    expect(of(splitLegend(ABROAD_TEXT.harbour.legend).word)!.count).toBe(a.packages);
    expect(of("warehouse")!.count).toBe(a.warehouses);
    expect(of("container stack")!.count).toBe(a.containers);
    expect(of(splitLegend(ABROAD_TEXT.country.legend).word)!.count).toBe(a.countries.length);
    expect(of("closed border crossing, barrier down")!.count).toBe(a.closed);
    expect(of("border crossing")!.count).toBe(A.gates.length - a.closed);
    expect(of("ruin in fog")!.count).toBe(a.projects.missing);
    // Samples have the colours of the night in dark mode.
    expect(landKey(S, true)[0]!.entries[0]!.color).toBe(LAND_COLORS.forest.night);
    expect(land.entries[0]!.color).toBe(LAND_COLORS.forest.day);
  });

  it("names only what is there", () => {
    expect(landKey(null)).toEqual([]);
    expect(landKey(gridCity().city)).toEqual([]);
    expect(landLegend(gridCity().city)).toEqual([]);
    // Crossings that did not all find a place: a missing bridge says nothing.
    const partial = { ...S, crossingsComplete: false };
    expect(landKey(partial)[1]!.entries.map((e) => e.word)).not.toContain("no bridge");
    // No closed crossing, no drift, no ruin: no word about them.
    const tidy = withAbroad((a) => {
      a.gates = a.gates.filter((g) => !g.closed);
      a.roads = [];
      a.countries.forEach((c) => (c.gates = []));
      a.packages.forEach((p) => (p.versions = p.versions.slice(0, 1)));
    });
    const words = landKey(tidy)[2]!.entries.map((e) => e.word);
    expect(words).not.toContain("closed border crossing, barrier down");
    expect(words).not.toContain("ruin in fog");
    expect(words.some((w) => w.startsWith("orange band"))).toBe(false);
    expect(landLegend(tidy).some((i) => i.text.startsWith("barrier down"))).toBe(false);
    // All analysed: no fog inside the land.
    const clear = { ...S, flags: S.flags.map((f) => f & ~Flag.NotAnalyzed) };
    expect(landKey(clear)[0]!.entries.map((e) => e.word)).not.toContain("fog over a city");
  });

  it("joins the legend line and the key of the city only where the renderer draws the landscape", () => {
    const short = landLegend(S).map((i) => i.text);
    expect(short).toEqual(["forest: separate projects", "water: the border of a solution folder", "bridge: a dependency between two folders", "against the flow", "inside a cycle", "harbour: packages", "fog: outside the solution", "barrier down: closed border crossing"]);
    for (const item of landLegend(S)) expect(item.swatch === "none" || typeof item.color === "string").toBe(true);
    const line = legendItems("overview", "overview", S, undefined, null, false, true).map((i) => i.text);
    expect(line.slice(-short.length)).toEqual(short);
    expect(legendItems("overview", "overview", S).map((i) => i.text)).not.toContain(short[0]);
    // The relations lens has its own legend: the landscape steps back.
    expect(legendItems("relations", "network", S, undefined, null, false, true).map((i) => i.text)).not.toContain(short[0]);
    const titles = (landscape: boolean) => cityKey(S, false, false, landscape).map((s) => s.title);
    // The sample city has a lighthouse (several projects use one package): the special places have a section too.
    expect(titles(false)).toEqual(["Buildings", "Windows and doors", "Ground", "Life", "Special places"]);
    expect(titles(true)).toEqual(["Buildings", "Windows and doors", "Ground", "Life", "Special places", "Landscape", "Roads and bridges", "Abroad"]);
    expect(cityKey(S, false, true, true).map((s) => s.title).at(-1)).toBe("Beyond the land");
    // The water is explained once: with the landscape, not with the ground.
    const ground = (landscape: boolean) => cityKey(S, false, false, landscape).find((s) => s.title === "Ground")!.entries.map((e) => e.word);
    expect(ground(false)).toContain("water");
    expect(ground(true)).not.toContain("water");
  });
});

describe("mini map: a hint of forest and water", () => {
  const DAY: MinimapPaint = { dusk: false, colors: null, palette: null, states: null };
  const frame = minimapFrame(landBounds(S), 170, 170);
  const collect = (city: CityPackage, paint: MinimapPaint) => {
    const rects: { x: number; y: number; w: number; h: number; color: string }[] = [];
    const n = drawLandscape(city, paint, frame, (x, y, w, h, color) => rects.push({ x, y, w, h, color }));
    return { n, rects };
  };

  it("draws the forests first and the water on top, as wide as the layout made them, and nothing else", () => {
    const { n, rects } = collect(S, DAY);
    const areas = landscapeAreas(S);
    const waters = areas.filter((a) => a.kind === Landscape.Water).length;
    expect(n).toBe(rects.length);
    const colors = [...new Set(rects.map((r) => r.color))];
    expect(colors).toHaveLength(2);
    // Water is never dropped, forest only where it is thinner than a pixel.
    expect(rects.filter((r) => r.color === colors[1])).toHaveLength(waters);
    expect(rects.findIndex((r) => r.color === colors[1])).toBe(rects.filter((r) => r.color === colors[0]).length);
    expect(n).toBeLessThanOrEqual(areas.filter((a) => a.kind === Landscape.Forest || a.kind === Landscape.Water).length);
    for (const r of rects) {
      expect(r.w).toBeGreaterThanOrEqual(0.75);
      expect(r.h).toBeGreaterThanOrEqual(0.75);
      // Inside the land: mountains, coast and abroad are not on the mini map.
      expect(r.x).toBeGreaterThanOrEqual(-0.01);
      expect(r.y).toBeGreaterThanOrEqual(-0.01);
      expect(r.x + r.w).toBeLessThanOrEqual(frame.width + 1);
      expect(r.y + r.h).toBeLessThanOrEqual(frame.height + 1);
    }
  });

  it("has other colours at night and at dusk, hides with a hidden region, and is left to the old rule without landscape", () => {
    const day = new Set(collect(S, DAY).rects.map((r) => r.color));
    const night = new Set(collect(S, { ...DAY, night: true }).rects.map((r) => r.color));
    const dusk = new Set(collect(S, { ...DAY, dusk: true }).rects.map((r) => r.color));
    for (const c of night) expect(day.has(c)).toBe(false);
    for (const c of dusk) expect(day.has(c)).toBe(false);
    const states = new Uint8Array(S.nodeCount);
    const region = landscapeAreas(S).find((a) => a.kind === Landscape.Water)!.node;
    states[region] = NodeState.Hidden;
    const owned = landscapeAreas(S).filter((a) => a.kind === Landscape.Water && a.node === region).length;
    expect(collect(S, { ...DAY, states }).n).toBe(collect(S, DAY).n - owned);
    const plain = gridCity().city;
    expect(drawLandscape(plain, DAY, minimapFrame(landBounds(plain), 170, 170), () => {})).toBe(0);
    expect(drawWater(plain, DAY, minimapFrame(landBounds(plain), 170, 170), () => {})).toBe(0);
  });
});
