import { describe, expect, it } from "vitest";
import { Flag, NodeKind } from "@codecivitas/core";
import { buildCityIndex, tileInstances, tileOfInstance } from "../src/render/city-index.js";
import { ARC_END_MIN_PX, arcOpacity, arcWidth } from "../src/render/arc-style.js";
import {
  FLAT_ARCS_FULL,
  FLAT_ARC_FINE_OPACITY,
  FLAT_ARC_FINE_PIECES,
  FLAT_ARC_OPACITY,
  FLAT_ARC_PIECES,
  FLAT_ARC_WIDTH,
  arcPoint,
  fineArcCount,
  flatArcRuns,
  flatArcs,
  isThinRun,
  leadingArcs,
  sameFlatArcs,
} from "../src/render/flat/flat-arcs.js";
import {
  buildingColor,
  flatLight,
  heightShade,
  hexOf,
  isDashedGround,
  landColor,
  outsideColor,
  surfaceColor,
  type FlatLight,
} from "../src/render/flat/flat-paint.js";
import {
  changedTiles,
  groundPicture,
  groundScale,
  GroupCollector,
  LIT_FEW,
  LIT_FEW_MIN_PX,
  LIT_MIN_PX,
  litMinPx,
  litRects,
  PaletteCache,
  plateStates,
  platesChanged,
  SPIRE_MIN_PX,
  SPIRE_ROOF_MIN_PX,
  SPIRE_SHADOW_SHARE,
  spireMark,
  tilePicture,
  tilesInView,
} from "../src/render/flat/flat-scene.js";
import { Ground, SurfaceList } from "../src/render/landscape.js";
import { abroadSurfaces, drifts, packageColor } from "../src/render/abroad-view.js";
import type { LandScene } from "../src/render/land-scene.js";
import { NodeState, type RenderArc } from "../src/render/types.js";
import { gridCity, sampleCity } from "./helpers.js";

const DAY: FlatLight = { night: false, dusk: false };
const NIGHT: FlatLight = { night: true, dusk: false };
const DUSK: FlatLight = { night: false, dusk: true };
const lum = (c: readonly number[]) => c[0]! * 0.299 + c[1]! * 0.587 + c[2]! * 0.114;

describe("colours of the map", () => {
  it("reads the time of day from the daylight", () => {
    expect(flatLight("day")).toEqual(DAY);
    expect(flatLight("night")).toEqual(NIGHT);
    expect(flatLight("dusk")).toEqual(DUSK);
  });

  it("writes colours as #rrggbb within a byte", () => {
    expect(hexOf([300, -5, 127.6])).toBe("#ff0080");
  });

  it("shows height as brightness: the tallest lighter, the lowest darker", () => {
    expect(heightShade(0, 100)).toBeCloseTo(0.86, 9);
    expect(heightShade(100, 100)).toBeCloseTo(1.12, 9);
    expect(heightShade(25, 100)).toBeGreaterThan(heightShade(0, 100));
    expect(heightShade(500, 100)).toBeCloseTo(1.12, 9);
    expect(heightShade(5, 0)).toBeCloseTo(0.86, 9);
  });

  it("paints a building's states as the city does", () => {
    const raw: [number, number, number] = [60, 120, 200];
    const plain = buildingColor(raw, 0, 0, DAY);
    expect(plain).toEqual([60, 120, 200]);
    const selected = buildingColor(raw, 0, NodeState.Selected, DAY);
    // Towards orange.
    expect(selected[0]).toBeGreaterThan(200);
    expect(selected[2]).toBeLessThan(100);
    const highlighted = buildingColor(raw, 0, NodeState.Highlighted, DAY);
    expect(highlighted[0]).toBeGreaterThan(plain[0]);
    expect(lum(buildingColor(raw, 0, NodeState.Hovered, DAY))).toBeGreaterThan(lum(plain));
    const test = buildingColor(raw, Flag.Test, 0, DAY);
    expect(Math.max(...test) - Math.min(...test)).toBeLessThan(Math.max(...plain) - Math.min(...plain));
  });

  it("lets the city step back at dusk and the data glow", () => {
    const raw: [number, number, number] = [60, 120, 200];
    const quiet = buildingColor(raw, 0, 0, DUSK);
    const dimmed = buildingColor(raw, 0, NodeState.Dimmed, DUSK);
    const lit = buildingColor(raw, 0, NodeState.Highlighted, DUSK);
    expect(lum(quiet)).toBeLessThan(lum(raw));
    expect(lum(dimmed)).toBeLessThan(lum(quiet));
    expect(lit).toEqual([60, 120, 200]);
    // Deeper in dark mode.
    expect(lum(buildingColor(raw, 0, 0, { night: true, dusk: true }))).toBeLessThan(lum(quiet));
    expect(lum(buildingColor(raw, 0, NodeState.Selected, DUSK))).toBeGreaterThan(200);
  });

  it("has a colour for every kind of ground; the ferry line is a dashed line in it", () => {
    for (const kind of Object.values(Ground)) {
      expect(surfaceColor(kind, 0, DAY)).not.toBeNull();
      expect(isDashedGround(kind)).toBe(kind === Ground.FerryLine);
    }
    expect(surfaceColor(999, 0, DAY)).toBeNull();
    // Dimmed ground and dusk ground are darker or greyer than plain day ground.
    const water = surfaceColor(Ground.Water, 0, DAY)!;
    expect(lum(surfaceColor(Ground.Water, 0, DUSK)!)).toBeLessThan(lum(water));
  });

  it("sets outside and land apart, by day and at night", () => {
    expect(outsideColor(DAY)).not.toBe(landColor(DAY));
    expect(landColor(NIGHT)).not.toBe(landColor(DAY));
    expect(outsideColor(DUSK)).not.toBe(outsideColor(DAY));
  });
});

describe("pictures of ground and buildings", () => {
  it("makes ground pictures at powers of two", () => {
    expect(groundScale(1)).toBe(1);
    expect(groundScale(3)).toBe(2);
    expect(groundScale(0.3)).toBe(0.25);
    expect(groundScale(0)).toBeGreaterThan(0);
  });

  it("groups by colour within a layer and keeps the order of layers", () => {
    const g = new GroupCollector();
    g.add(0, "#111111", 0, 0, 1, 1);
    g.add(0, "#222222", 1, 0, 1, 1);
    g.add(0, "#111111", 2, 0, 1, 1);
    g.add(1, "#111111", 3, 0, 1, 1);
    g.add(1, "#111111", 4, 0, 0, 1);
    const groups = g.finish();
    expect(groups.map((x) => x.color)).toEqual(["#111111", "#222222", "#111111"]);
    expect(groups[0]!.rects).toEqual([0, 0, 1, 1, 2, 0, 1, 1]);
    expect(groups[2]!.rects).toEqual([3, 0, 1, 1]);
  });

  it("does not let a district glow because a building in it does", () => {
    const { city, buildings, districts } = gridCity();
    const states = new Uint8Array(city.nodeCount);
    states[buildings[0]![0]!] = NodeState.Highlighted;
    states[districts[1]!] = NodeState.Dimmed;
    const plates = plateStates(city, states)!;
    expect(plates[buildings[0]![0]!]).toBe(0);
    expect(plates[districts[1]!]).toBe(NodeState.Dimmed);
    expect(plateStates(city, new Uint8Array(3))).toBeNull();
  });

  it("paints every building of a tile once, without the hidden ones", () => {
    const city = sampleCity("S");
    const index = buildCityIndex(city);
    const states = new Uint8Array(city.nodeCount);
    const [start, end] = tileInstances(index, 0);
    states[index.order[start]!] = NodeState.Hidden;
    states[index.order[start + 1]!] = NodeState.Hatched;
    const pic = tilePicture(index, 0, { colors: null, palette: null, states, light: DAY }, new PaletteCache());
    const rects = pic.groups.reduce((n, g) => n + g.rects.length / 4, 0);
    expect(rects).toBe(end - start - 1);
    expect(pic.hatched.length).toBe(4);
    expect(pic.dotted.length).toBe(0);
    for (const g of pic.groups) expect(g.color).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("keeps what a lens lights at a least size in the overview of a large city", () => {
    const city = sampleCity("S");
    const index = buildCityIndex(city);
    const states = new Uint8Array(city.nodeCount);
    const [start] = tileInstances(index, 0);
    const lit = index.order[start]!;
    const both = index.order[start + 1]!;
    states[lit] = NodeState.Highlighted;
    states[both] = NodeState.Highlighted | NodeState.Dimmed;
    states[index.order[start + 2]!] = NodeState.Dimmed;
    const pic = tilePicture(index, 0, { colors: null, palette: null, states, light: DAY }, new PaletteCache());
    // Only the building that is lit and not dimmed, in the colour it is painted with.
    expect(pic.lit.length).toBe(1);
    const o = lit * 4;
    const [x, z, w, d] = [city.lot[o]!, city.lot[o + 1]!, city.lot[o + 2]!, city.lot[o + 3]!];
    expect(pic.lit[0]!.marks).toEqual([x + w / 2, z + d / 2, Math.min(w, d)]);
    expect(pic.groups.some((g) => g.color === pic.lit[0]!.color)).toBe(true);
    // Smaller than LIT_MIN_PX on screen: a square of that size around its middle; large enough: drawn as it is.
    const small = LIT_MIN_PX / Math.min(w, d) / 4;
    const [sx, sz, sw, sd] = litRects(pic.lit[0]!.marks, small);
    expect(sw).toBeCloseTo(LIT_MIN_PX / small, 9);
    expect(sd).toBeCloseTo(sw!, 9);
    expect(sx! + sw! / 2).toBeCloseTo(x + w / 2, 9);
    expect(sz! + sd! / 2).toBeCloseTo(z + d / 2, 9);
    expect(litRects(pic.lit[0]!.marks, (LIT_MIN_PX / Math.min(w, d)) * 2)).toEqual([]);
    expect(litRects(pic.lit[0]!.marks, 0)).toEqual([]);
    // A few lit buildings keep a larger size; many keep the small one, so they do not grow into each other.
    const kinds = new Uint8Array(LIT_FEW + 2).fill(NodeKind.Building);
    const many = new Uint8Array(LIT_FEW + 2).fill(NodeState.Highlighted);
    expect(litMinPx(many, kinds)).toBe(LIT_MIN_PX);
    many[0] = NodeState.Highlighted | NodeState.Dimmed;
    many[1] = NodeState.Highlighted | NodeState.Hidden;
    expect(litMinPx(many, kinds)).toBe(LIT_FEW_MIN_PX);
    expect(litMinPx(null, kinds)).toBe(LIT_MIN_PX);
    // Without a lens nothing is lit.
    expect(tilePicture(index, 0, { colors: null, palette: null, states: null, light: DAY }).lit).toEqual([]);
  });

  it("knows which tiles a change of states touches", () => {
    const city = sampleCity("S");
    const index = buildCityIndex(city);
    const before = new Uint8Array(city.nodeCount);
    const after = new Uint8Array(before);
    const j = Math.floor(index.buildingCount / 2);
    after[index.order[j]!] = NodeState.Hovered;
    expect([...changedTiles(index, before, after)]).toEqual([tileOfInstance(index, j)]);
    expect(changedTiles(index, null, after).size).toBe(index.tileCount);
    // Hover and selection of a plate are frames on top; dimming changes its colour.
    const district = city.kind.findIndex((k) => k === NodeKind.District);
    const hovered = new Uint8Array(before);
    hovered[district] = NodeState.Hovered | NodeState.Selected;
    expect(platesChanged(city, before, hovered)).toBe(false);
    hovered[district] = NodeState.Dimmed;
    expect(platesChanged(city, before, hovered)).toBe(true);
  });

  it("finds the tiles in view", () => {
    const city = sampleCity("S");
    const index = buildCityIndex(city);
    const out = new Uint8Array(index.tileCount);
    const lot = city.lot;
    expect(tilesInView(index, lot[0]!, lot[1]!, lot[0]! + lot[2]!, lot[1]! + lot[3]!, out)).toBe(index.tileCount);
    expect(tilesInView(index, -1e6, -1e6, -1e6 + 1, -1e6 + 1, out)).toBe(0);
  });

  it("paints the ground of a city without landscape: water, plates, green", () => {
    const city = sampleCity("S");
    const pic = groundPicture({ city, land: null, colors: null, palette: null, states: null, light: DAY, scale: 1 });
    expect(pic.scale).toBe(1);
    expect(pic.groups.length).toBeGreaterThan(2);
    for (const g of pic.groups) expect(g.rects.length % 4).toBe(0);
  });

  it("paints the lots of the packages on the quay in their colour, not black", () => {
    const city = sampleCity("S");
    const a = city.abroad!;
    const list = new SurfaceList();
    abroadSurfaces(city, list);
    const land = { surfaces: list.finish() } as unknown as LandScene;
    const pic = groundPicture({ city, land, colors: null, palette: null, states: null, light: DAY, scale: 1 });
    const colors = new Set(pic.groups.map((g) => g.color));
    const steady = a.packages.filter((p) => !drifts(p));
    expect(steady.length).toBeGreaterThan(0);
    for (const p of steady) expect(colors).toContain(hexOf(packageColor(p)));
  });
});

describe("arcs on the map", () => {
  const { city, buildings } = gridCity();
  const index = buildCityIndex(city);
  const arc = (from: number, to: number, extra: Partial<RenderArc> = {}): RenderArc => ({
    from,
    to,
    arc: { from: "a", to: "b", kind: "call", count: 4, edges: 1, uncertain: false, distance: 1 },
    ...extra,
  });

  it("runs from the middle of one node to the other, bent to the left of its way", () => {
    const a = buildings[0]![0]!;
    const b = buildings[2]![0]!;
    const [curve] = flatArcs(index, [arc(a, b)], null);
    const [x0, z0] = arcPoint(index, a);
    const [x1, z1] = arcPoint(index, b);
    expect(curve!.points.length).toBe((FLAT_ARC_PIECES + 1) * 2);
    expect(curve!.points[0]).toBeCloseTo(x0, 9);
    expect(curve!.points[1]).toBeCloseTo(z0, 9);
    expect(curve!.points[FLAT_ARC_PIECES * 2]).toBeCloseTo(x1, 9);
    expect(curve!.points[FLAT_ARC_PIECES * 2 + 1]).toBeCloseTo(z1, 9);
    // Left of the way, north up: the cross product of way and middle point is negative (z grows south).
    const mx = curve!.points[FLAT_ARC_PIECES]!;
    const mz = curve!.points[FLAT_ARC_PIECES + 1]!;
    const cross = (x1 - x0) * (mz - z0) - (z1 - z0) * (mx - x0);
    expect(cross).toBeLessThan(0);
  });

  it("narrows towards what it points at and lies lighter and thinner than in the city", () => {
    const [curve] = flatArcs(index, [arc(buildings[0]![0]!, buildings[1]![0]!)], null);
    for (let s = 1; s < curve!.widths.length; s++) expect(curve!.widths[s]!).toBeLessThanOrEqual(curve!.widths[s - 1]!);
    expect(curve!.widths[0]!).toBeLessThan(arcWidth(4) * FLAT_ARC_WIDTH + 1e-6);
    expect(curve!.opacity).toBeCloseTo(arcOpacity(1) * FLAT_ARC_OPACITY, 9);
  });

  it("leaves out arcs to hidden ends and to itself, dashes uncertain ones", () => {
    const a = buildings[0]![0]!;
    const b = buildings[0]![1]!;
    const states = new Uint8Array(city.nodeCount);
    states[b] = NodeState.Hidden;
    expect(flatArcs(index, [arc(a, b), arc(a, a), arc(a, 9999)], states)).toEqual([]);
    const [dashed] = flatArcs(index, [arc(a, b, { arc: { from: "a", to: "b", kind: "call", count: 1, edges: 1, uncertain: true, distance: 1 } })], null);
    expect(dashed!.pattern).toBe("dashed");
    const [dotted] = flatArcs(index, [arc(a, b, { pattern: "dotted" })], null);
    expect(dotted!.pattern).toBe("dotted");
  });

  it("ranks very many arcs: most code locations first, then nearest to the focus, the certain, the earlier", () => {
    const of = (count: number, distance = 1, uncertain = false) => arc(1, 2, { arc: { from: "a", to: "b", kind: "call", count, edges: 1, uncertain, distance } });
    // Up to the limit every arc leads: nothing to rank.
    expect(leadingArcs([])).toBeNull();
    expect(leadingArcs(Array.from({ length: FLAT_ARCS_FULL }, () => of(1)))).toBeNull();
    expect(leadingArcs([of(1), of(2)], 2)).toBeNull();
    // By count.
    expect([...leadingArcs([of(3), of(9), of(1), of(7)], 2)!]).toEqual([0, 1, 0, 1]);
    // Equal counts: the nearer one; a far strong one still leads a near weak one.
    expect([...leadingArcs([of(5, 3), of(5, 1), of(5, 2)], 1)!]).toEqual([0, 1, 0]);
    expect([...leadingArcs([of(5, 3), of(4, 1), of(5, 2)], 2)!]).toEqual([1, 0, 1]);
    // Then the certain one, then the one given first.
    expect([...leadingArcs([of(5, 1, true), of(5, 1), of(5, 1)], 1)!]).toEqual([0, 1, 0]);
    expect([...leadingArcs([of(5), of(5), of(5)], 2)!]).toEqual([1, 1, 0]);
    // A count that is no number is the weakest; no room at all makes every arc fine.
    expect([...leadingArcs([of(Number.NaN), of(1)], 1)!]).toEqual([0, 1]);
    expect([...leadingArcs([of(2), of(1)], 0)!]).toEqual([0, 0]);
    expect([...leadingArcs([of(2), of(1)], -3)!]).toEqual([0, 0]);
    // Of two thousand, two hundred lead, and none of the others is stronger than any of them.
    const many = Array.from({ length: 2000 }, (_, k) => of(1 + ((k * 37) % 211), 1 + (k % 3)));
    const lead = leadingArcs(many)!;
    expect(lead.reduce((n, v) => n + v, 0)).toBe(FLAT_ARCS_FULL);
    const weakest = Math.min(...many.filter((_, k) => lead[k] === 1).map((a) => a.arc.count));
    const strongest = Math.max(...many.filter((_, k) => lead[k] === 0).map((a) => a.arc.count));
    expect(strongest).toBeLessThanOrEqual(weakest);
  });

  it("draws the leading arcs of very many in full, as the arcs of a lens, and the others as fine lines under them", () => {
    const all = buildings.flat();
    const list = (n: number) =>
      Array.from({ length: n }, (_, k) => {
        const from = all[k % all.length]!;
        const to = all[(k * 7 + 1 + Math.floor(k / all.length)) % all.length]!;
        return arc(from, to === from ? all[(k + 1) % all.length]! : to, { arc: { from: "a", to: "b", kind: k % 2 ? "call" : "inherit", count: 1 + ((k * 37) % 211), edges: 1, uncertain: k % 9 === 0, distance: 1 } });
      });
    // Up to the limit nothing is fine.
    const few = flatArcs(index, list(FLAT_ARCS_FULL), null);
    expect(few).toHaveLength(FLAT_ARCS_FULL);
    expect(fineArcCount(few)).toBe(0);
    expect(fineArcCount(flatArcs(index, list(FLAT_ARCS_FULL + 1), null))).toBe(1);
    const many = list(2000);
    const curves = flatArcs(index, many, null);
    expect(curves).toHaveLength(2000);
    expect(fineArcCount(curves)).toBe(2000 - FLAT_ARCS_FULL);
    // The fine ones come first, so the leading ones are drawn over them; each group in the order given.
    expect(curves.findIndex((c) => !c.fine)).toBe(2000 - FLAT_ARCS_FULL);
    const lead = leadingArcs(many)!;
    const given = [...many.filter((_, k) => lead[k] === 0), ...many.filter((_, k) => lead[k] === 1)];
    curves.forEach((c, k) => {
      const a = given[k]!;
      const [x0, z0] = arcPoint(index, a.from);
      const [x1, z1] = arcPoint(index, a.to);
      const [alone] = flatArcs(index, [a], null);
      // Either way: the same ends, colour and pattern.
      expect(c.points[0]).toBeCloseTo(x0, 9);
      expect(c.points[1]).toBeCloseTo(z0, 9);
      expect(c.points[c.points.length - 2]).toBeCloseTo(x1, 9);
      expect(c.points[c.points.length - 1]).toBeCloseTo(z1, 9);
      expect(c.color).toBe(alone!.color);
      expect(c.pattern).toBe(alone!.pattern);
      if (c.fine) {
        // One stroke of the thinnest width from end to end, lighter.
        expect(c.points.length).toBe((FLAT_ARC_FINE_PIECES + 1) * 2);
        expect([...c.runs]).toEqual([0, FLAT_ARC_FINE_PIECES, Math.fround(ARC_END_MIN_PX)]);
        expect(isThinRun(c.runs[2]!)).toBe(true);
        expect(c.opacity).toBeCloseTo(alone!.opacity * FLAT_ARC_FINE_OPACITY, 9);
      } else {
        // As if it were one of few: widths, strokes and opacity.
        expect([...c.widths]).toEqual([...alone!.widths]);
        expect([...c.runs]).toEqual([...alone!.runs]);
        expect(c.opacity).toBe(alone!.opacity);
      }
    });
    // An arc to a hidden end is not counted: of 201 with one hidden, 200 are left and all are drawn in full.
    const states = new Uint8Array(city.nodeCount);
    const more = list(FLAT_ARCS_FULL + 1);
    const lone = buildings[3]![8]!;
    more[0] = arc(all[0]!, lone);
    for (let k = 1; k < more.length; k++) if (more[k]!.from === lone || more[k]!.to === lone) more[k] = arc(all[1]!, all[2]!);
    expect(fineArcCount(flatArcs(index, more, states))).toBe(1);
    states[lone] = NodeState.Hidden;
    const left = flatArcs(index, more, states);
    expect(left).toHaveLength(FLAT_ARCS_FULL);
    expect(fineArcCount(left)).toBe(0);
  });

  it("strokes the arcs of a lens as before: a solid one piece by piece, a dashed or dotted one in three steps", () => {
    const a = buildings[0]![0]!;
    const b = buildings[2]![0]!;
    const uncertain = { arc: { from: "a", to: "b", kind: "call", count: 40, edges: 1, uncertain: true, distance: 1 } };
    const [solid, dashed, dotted] = flatArcs(index, [arc(a, b), arc(b, a, uncertain), arc(a, b, { pattern: "dotted" })], null);
    // Solid: every piece a stroke of its own width, from point to point.
    expect(solid!.runs.length).toBe(FLAT_ARC_PIECES * 3);
    for (let p = 0; p < FLAT_ARC_PIECES; p++) expect([...solid!.runs.subarray(p * 3, p * 3 + 3)]).toEqual([p, p + 1, solid!.widths[p]]);
    // Dashed and dotted: three strokes that follow each other, each as wide as its middle piece.
    for (const c of [dashed!, dotted!]) {
      expect([...c.runs].filter((_, k) => k % 3 !== 2)).toEqual([0, 5, 5, 10, 10, 16]);
      expect([c.runs[2], c.runs[5], c.runs[8]]).toEqual([c.widths[2], c.widths[7], c.widths[13]]);
    }
    // The widths never grow along an arc.
    for (const c of [solid!, dashed!, dotted!]) for (let r = 5; r < c.runs.length; r += 3) expect(c.runs[r]!).toBeLessThanOrEqual(c.runs[r - 3]!);
  });

  it("strokes the thin end of an arc among very many in one stroke", () => {
    // Up to the limit nothing is joined, whatever the widths.
    const even = Float32Array.from([1.1, 1.1, 1.1, 1.1]);
    expect([...flatArcRuns(even, "solid", false)]).toEqual([0, 1, even[0], 1, 2, even[0], 2, 3, even[0], 3, 4, even[0]]);
    expect([...flatArcRuns(even, "solid", true)]).toEqual([0, 4, even[0]]);
    const falling = Float32Array.from([2.4, 1.9, 1.1, 1.1]);
    expect([...flatArcRuns(falling, "solid", true)]).toEqual([0, 1, falling[0], 1, 2, falling[1], 2, 4, falling[2]]);
    expect([...flatArcRuns(falling, "dashed", true)]).toEqual([0, 1, falling[0], 1, 2, falling[1], 2, 4, falling[3]]);
    expect([...flatArcRuns(even, "dotted", true)]).toEqual([0, 4, even[0]]);
    expect(flatArcRuns(new Float32Array(0), "solid", true).length).toBe(0);
    // Two thousand arcs: every curve is covered from its first point to its last, in far fewer strokes than pieces.
    const a = buildings[0]![0]!;
    const b = buildings[2]![0]!;
    const counts = [1, 3, 12, 60, 200];
    const many = Array.from({ length: 2000 }, (_, k) => arc(a, b, { arc: { from: "a", to: "b", kind: "call", count: counts[k % 5]!, edges: 1, uncertain: k % 9 === 0, distance: 1 } }));
    const curves = flatArcs(index, many, null);
    let strokes = 0;
    let pieces = 0;
    for (const c of curves) {
      const n = c.widths.length;
      pieces += n;
      strokes += c.runs.length / 3;
      expect(c.runs[0]).toBe(0);
      expect(c.runs[c.runs.length - 2]).toBe(n);
      for (let r = 3; r < c.runs.length; r += 3) {
        expect(c.runs[r]).toBe(c.runs[r - 2]);
        expect(c.runs[r + 2]!).toBeLessThanOrEqual(c.runs[r - 1]!);
      }
      // A fine arc is the thin run, which the map draws one pixel wide.
      if (c.fine) expect(c.runs.length).toBe(3);
    }
    expect(strokes).toBeLessThan(pieces * 0.3);
    expect(isThinRun(ARC_END_MIN_PX)).toBe(true);
    expect(isThinRun(Math.fround(ARC_END_MIN_PX))).toBe(true);
    expect(isThinRun(1.2)).toBe(false);
  });

  it("knows the same curves again, so their picture is kept when the window sets them anew", () => {
    const a = buildings[0]![0]!;
    const b = buildings[2]![0]!;
    const c = buildings[1]![1]!;
    const list = [arc(a, b), arc(b, c, { pattern: "dotted" }), arc(a, c, { color: "#123456", opacity: 0.4 })];
    const one = flatArcs(index, list, null);
    expect(sameFlatArcs(one, one)).toBe(true);
    // The same arcs in a new list, and with states that hide nothing of them.
    expect(sameFlatArcs(one, flatArcs(index, list.map((x) => ({ ...x })), null))).toBe(true);
    const states = new Uint8Array(city.nodeCount);
    states[buildings[3]![3]!] = NodeState.Hidden;
    states[a] = NodeState.Dimmed | NodeState.Selected;
    expect(sameFlatArcs(one, flatArcs(index, list, states))).toBe(true);
    expect(sameFlatArcs([], [])).toBe(true);
    // Anything that shows makes them different: one hidden, another end, colour, opacity, pattern, width, order.
    states[c] = NodeState.Hidden;
    expect(sameFlatArcs(one, flatArcs(index, list, states))).toBe(false);
    expect(sameFlatArcs(one, flatArcs(index, [arc(a, c), list[1]!, list[2]!], null))).toBe(false);
    expect(sameFlatArcs(one, flatArcs(index, [list[0]!, list[1]!, { ...list[2]!, color: "#123457" }], null))).toBe(false);
    expect(sameFlatArcs(one, flatArcs(index, [list[0]!, list[1]!, { ...list[2]!, opacity: 0.5 }], null))).toBe(false);
    expect(sameFlatArcs(one, flatArcs(index, [list[0]!, arc(b, c), list[2]!], null))).toBe(false);
    expect(sameFlatArcs(one, flatArcs(index, [{ ...list[0]!, width: 5 }, list[1]!, list[2]!], null))).toBe(false);
    expect(sameFlatArcs(one, flatArcs(index, [list[1]!, list[0]!, list[2]!], null))).toBe(false);
    expect(sameFlatArcs(one, [])).toBe(false);
  });
});

describe("the spire of a capped building on the map", () => {
  it("stands in the middle of the roof, grows with the spire and keeps inside the roof", () => {
    // A roof of 30 × 20 m at 2 px per metre.
    const low = spireMark(100, 200, 30, 20, 13.2, 2)!;
    const high = spireMark(100, 200, 30, 20, 66, 2)!;
    expect(low.x).toBe(115);
    expect(low.z).toBe(210);
    expect(high.r).toBeGreaterThan(low.r);
    expect(high.shadow).toBeGreaterThan(low.shadow);
    expect(high.r).toBeLessThanOrEqual(20 * 0.45);
    expect(spireMark(100, 200, 30, 20, 500, 2)!.r).toBeCloseTo(9, 9);
    expect(high.shadow).toBeCloseTo(66 * SPIRE_SHADOW_SHARE, 9);
    // Far out, the smallest spire still shows as a dot; a roof too small for one shows none.
    const far = spireMark(100, 200, 30, 20, 13.2, 0.2)!;
    expect(far.r * 0.2).toBeCloseTo(SPIRE_MIN_PX, 9);
    expect(spireMark(100, 200, 30, 20, 13.2, (SPIRE_ROOF_MIN_PX - 0.1) / 20)).toBeNull();
    // No spire, no mark.
    expect(spireMark(100, 200, 30, 20, 0, 2)).toBeNull();
    expect(spireMark(100, 200, 30, 20, 13.2, 0)).toBeNull();
  });
});
