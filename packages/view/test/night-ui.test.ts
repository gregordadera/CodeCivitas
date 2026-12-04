import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  EMPTY_SCENE,
  NodeKind,
  type Arc,
  type CityPackage,
  type Model,
  type ResolvedScene,
} from "@codecivitas/core";
import { paintRelations } from "../src/app/relations.js";
import { ARC_DAY_INK, ARC_NIGHT_INK } from "../src/render/arc-style.js";
import { CAR_PARK_COLORS } from "../src/render/car-parks.js";
import { ParkFamily, parkMapColor } from "../src/render/park-kinds.js";
import { TOWN, townColor } from "../src/render/town-colors.js";
import { NodeState } from "../src/render/types.js";
import {
  drawGreens,
  drawPlates,
  drawWater,
  minimapBackground,
  minimapFrame,
  landBounds,
  type MinimapPaint,
} from "../src/ui/minimap.js";
import { cityKey, legendItems, NIGHT_WINDOWS_TEXT } from "../src/ui/panels.js";
import { gridCity, sampleCity } from "./helpers.js";

const model = JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;
const shop: CityPackage = buildCity(model).city;

describe("legend at night", () => {
  it("names the lit windows, first of what the townscape means, and only at night", () => {
    const day = legendItems("overview", "overview", shop);
    const night = legendItems("overview", "overview", shop, undefined, null, true);
    expect(day.map((i) => i.text)).not.toContain(NIGHT_WINDOWS_TEXT);
    const entry = night.find((i) => i.text === NIGHT_WINDOWS_TEXT);
    expect(entry).toEqual({ swatch: "box", color: TOWN.windowLit, text: "lit windows: referenced by other types" });
    // Before the park: the line is short, and this is what the night adds.
    const texts = night.map((i) => i.text);
    expect(texts.indexOf(NIGHT_WINDOWS_TEXT)).toBeLessThan(texts.indexOf("park: free building land"));
    // Everything the day explains is still explained.
    for (const item of day) expect(texts).toContain(item.text);
  });

  it("shows the samples in the colours of the night", () => {
    const night = legendItems("overview", "overview", shop, undefined, null, true);
    expect(night.find((i) => i.text === "park: free building land")?.color).toBe(townColor("park", true));
    expect(night.find((i) => i.text === "main connections")?.color).toBe(ARC_NIGHT_INK);
    expect(legendItems("overview", "overview", shop).find((i) => i.text === "main connections")?.color).toBe(ARC_DAY_INK);
  });

  it("says nothing about windows it cannot light: building land, a package without fan-in, a lens", () => {
    const texts = (city: CityPackage, lens = "overview", mode = "overview") => legendItems(lens, mode, city, undefined, null, true).map((i) => i.text);
    expect(texts({ ...shop, stage: "site" })).not.toContain(NIGHT_WINDOWS_TEXT);
    const { fanIn: _drop, ...bare } = shop;
    expect(texts(bare as CityPackage)).not.toContain(NIGHT_WINDOWS_TEXT);
    // Under the lens nothing but its data glows.
    expect(texts(shop, "relations", "network")).not.toContain(NIGHT_WINDOWS_TEXT);
    expect(texts(shop, "relations", "focus")).not.toContain(NIGHT_WINDOWS_TEXT);
  });

  it("explains lit and dark windows in the city key", () => {
    const section = (night: boolean) => cityKey(shop, night).find((s) => s.title === "Windows and doors")!;
    expect(section(false).entries.map((e) => e.word)).not.toContain("lit windows (at night)");
    const words = section(true).entries.map((e) => e.word);
    expect(words).toEqual(["windows", "lit windows (at night)", "dark windows (at night)", "door or open gate at the front", "no door at the front", "wall material"]);
    const lit = section(true).entries[1]!;
    expect(lit.color).toBe(TOWN.windowLit);
    expect(lit.meaning).toMatch(/other type refers/);
    // A fact of the model, worded as one: no verdict that something is unused.
    expect(section(true).entries[2]!.meaning).toMatch(/^no other type refers to it/);
    expect(cityKey(shop, true).find((s) => s.title === "Ground")!.entries[0]!.color).toBe(townColor("park", true));
  });
});

describe("main connections at night", () => {
  const arcs: Arc[] = [];
  const context = (night: boolean) => {
    const cities: string[] = [];
    for (let i = 0; i < shop.nodeCount && cities.length < 2; i++) if (shop.kind[i] === NodeKind.City) cities.push(shop.strings[shop.idRef[i]!]!);
    arcs.length = 0;
    arcs.push({ from: cities[0]!, to: cities[1]!, kind: "call", count: 5, edges: 2, uncertain: false, distance: 0 });
    const byId = new Map<string, number>();
    for (let i = 0; i < shop.nodeCount; i++) byId.set(shop.strings[shop.idRef[i]!]!, i);
    const scene: ResolvedScene = { ...EMPTY_SCENE };
    return { city: shop, indexOf: (id: string) => byId.get(id), scene, night };
  };

  it("are light ink on the dark ground and dark ink by day; the lens still asks for day", () => {
    const day = paintRelations(context(false), { mode: "overview", arcs, groups: [], truncated: false, pending: false });
    const night = paintRelations(context(true), { mode: "overview", arcs, groups: [], truncated: false, pending: false });
    expect(day.arcs).toHaveLength(1);
    expect(day.arcs[0]!.color).toBe(ARC_DAY_INK);
    expect(night.arcs[0]!.color).toBe(ARC_NIGHT_INK);
    expect(night.arcs[0]!.width).toBe(day.arcs[0]!.width);
    expect(night.arcs[0]!.opacity).toBe(day.arcs[0]!.opacity);
    // The appearance is not the lens: the paint still says "looking".
    expect(night.daylight).toBe("day");
  });
});

describe("mini map at night", () => {
  const sum = (c: string) => c.match(/\d+/g)!.map(Number).reduce((a, b) => a + b, 0);
  const DAY: MinimapPaint = { dusk: false, colors: null, palette: null, states: null };
  const NIGHT: MinimapPaint = { ...DAY, night: true };
  const DUSK: MinimapPaint = { ...DAY, dusk: true };
  const DEEP: MinimapPaint = { ...DAY, dusk: true, night: true };

  it("has four grounds, from the day down to the dusk of dark mode", () => {
    const [day, night, dusk, deep] = [minimapBackground(false), minimapBackground(false, true), minimapBackground(true), minimapBackground(true, true)];
    expect(new Set([day, night, dusk, deep]).size).toBe(4);
    expect(sum(night)).toBeLessThan(sum(day) / 3);
    expect(sum(dusk)).toBeLessThan(sum(night));
    expect(sum(deep)).toBeLessThan(sum(dusk));
  });

  it("draws the same plates darker, keeps districts lighter than their city, and marks what the lens marks", () => {
    const { city, districts, buildings } = gridCity();
    const frame = minimapFrame(landBounds(city), 200, 150);
    const collect = (paint: MinimapPaint) => {
      const rects: string[] = [];
      const n = drawPlates(city, paint, frame, (_x, _y, _w, _h, color) => rects.push(color));
      return { n, rects };
    };
    const day = collect(DAY);
    const night = collect(NIGHT);
    expect(night.n).toBe(day.n);
    night.rects.forEach((color, k) => expect(sum(color), `plate ${k}`).toBeLessThan(sum(day.rects[k]!)));
    // First rectangle a city, second its first district.
    expect(sum(night.rects[1]!)).toBeGreaterThan(sum(night.rects[0]!));
    // Lighter than at dusk: the night is for looking.
    const dusk = collect(DUSK);
    expect(sum(night.rects[1]!)).toBeGreaterThan(sum(dusk.rects[1]!));
    expect(sum(collect(DEEP).rects[1]!)).toBeLessThan(sum(dusk.rects[1]!));

    const states = new Uint8Array(city.nodeCount);
    states[buildings[2]![0]!] = NodeState.Highlighted;
    states[districts[0]!] = NodeState.Dimmed;
    const marked = collect({ ...NIGHT, states });
    expect(sum(marked.rects[1]!)).toBeLessThan(sum(night.rects[1]!)); // dimmed
    expect(marked.rects[4]).not.toBe(night.rects[4]); // holds the highlighted building
  });

  it("keeps water and green in their night colours", () => {
    const city = sampleCity("tiny");
    const frame = minimapFrame(landBounds(city), 300, 300);
    const colours = (draw: typeof drawWater, paint: MinimapPaint) => {
      const out = new Set<string>();
      draw(city, paint, frame, (_x, _y, _w, _h, color) => out.add(color));
      return [...out];
    };
    const rgb = (hex: string) => `rgb(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)})`;
    const greens = colours(drawGreens, NIGHT);
    expect(greens.length).toBeGreaterThan(0);
    // The ground of the night, the tones of the kinds of parks at night, the water of a pond, and the asphalt and the
    // sign of a car park at night.
    const night = [rgb(townColor("park", true)), rgb(townColor("cityGreen", true)), rgb(townColor("gravel", true)), rgb(townColor("water", true)), ...Object.values(ParkFamily).map((f) => rgb(parkMapColor(f, true))), rgb(CAR_PARK_COLORS.asphalt.night), rgb(CAR_PARK_COLORS.sign.night)];
    for (const c of greens) expect(night).toContain(c);
    for (const c of colours(drawGreens, DAY)) expect(greens).not.toContain(c);
    const water = colours(drawWater, NIGHT);
    if (water.length > 0) expect(water).toContain(rgb(townColor("water", true)));
  });
});
