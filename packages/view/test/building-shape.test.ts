import { describe, expect, it } from "vitest";
import { BUILDING_FORMS, BuildingForm, Flag, isPublicService, packTraits, Roof } from "@codecivitas/core";
import {
  BATTLEMENTS,
  bodyHeight,
  crownHeight,
  doorsAt,
  drawnForm,
  formOf,
  STAND_IN_FORMS,
  isGuessed,
  lanternHeight,
  roofTop,
  rowPitch,
  serviceCrown,
  SPIRE_MAX_SHARE,
  SPIRE_MIN,
  SPIRE_SHARE,
  SPIRE_SHARE_PER_DOUBLING,
  spireFoot,
  SPIRE_FOOT_GROW_PX,
  SPIRE_FOOT_PX,
  spireFootPx,
  spireDrawnLength,
  spireHeight,
  SPIRE_LENGTH_GROW_PX,
  SPIRE_LENGTH_PX,
  spireOf,
  spireRank,
  spireRatio,
  SPIRE_STRETCH_MAX,
  STOREY_DEFAULT,
  STOREY_TARGET,
  storeyOf,
  windowRows,
} from "../src/render/building-shape.js";
import { bodyHeightOf } from "../src/render/cutaway.js";
import { BUILDING_FRAGMENT, BUILDING_VERTEX } from "../src/render/three/building-shaders.js";
import { gridCity, sampleCity } from "./helpers.js";

describe("storeys: a row of windows stands for a round number of lines", () => {
  it("picks the round number of lines whose storey is closest to a real one", () => {
    // The sample city S: 0.214 m per line, so 15 lines make a storey of 3.2 m.
    expect(storeyOf(0.214)).toEqual({ metres: 15 * 0.214, lines: 15 });
    expect(storeyOf(1)).toEqual({ metres: 3, lines: 3 });
    expect(storeyOf(0.03).lines).toBe(100);
    for (const scale of [0.004, 0.02, 0.05, 0.1, 0.3, 0.7, 1.5, 3]) {
      const s = storeyOf(scale);
      expect(s.metres).toBeGreaterThanOrEqual(STOREY_TARGET / 2);
      expect(s.metres).toBeLessThanOrEqual(STOREY_TARGET * 2);
      expect(s.metres).toBeCloseTo(s.lines! * scale, 6);
    }
  });

  it("keeps a real storey where no round number fits, and a default without a scale", () => {
    expect(storeyOf(0.0005)).toEqual({ metres: STOREY_TARGET, lines: 6400 });
    expect(storeyOf(20)).toEqual({ metres: STOREY_TARGET, lines: 1 });
    for (const none of [undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(storeyOf(none)).toEqual({ metres: STOREY_DEFAULT, lines: null });
  });

  it("gives every building at least one row and counts a row once most of its storey is there", () => {
    expect(windowRows(0, 3.2)).toBe(0);
    expect(windowRows(5, 0)).toBe(0);
    expect(windowRows(1.5, 3.2)).toBe(1);
    expect(windowRows(3.2, 3.2)).toBe(1);
    expect(windowRows(5.9, 3.2)).toBe(1);
    expect(windowRows(6.1, 3.2)).toBe(2);
    expect(windowRows(60, 3.2)).toBe(18);
    // Twice the lines, twice the rows: heights can be counted.
    for (const rows of [2, 5, 9]) expect(windowRows(rows * 2 * 3.2, 3.2)).toBe(2 * windowRows(rows * 3.2, 3.2));
    expect(rowPitch(1.5, 3.2)).toBe(1.5);
    expect(rowPitch(30, 3.2)).toBe(3.2);
  });
});

describe("height of the body and of what stands on the roof", () => {
  it("takes the roof off the height, per roof shape", () => {
    expect(bodyHeight(Roof.Flat, 0, 8, 6, 20)).toBe(20);
    expect(bodyHeight(Roof.Truss, 0, 8, 6, 20)).toBe(17);
    expect(bodyHeight(Roof.Truss, 0, 8, 6, 2)).toBeCloseTo(1.2, 6);
    expect(bodyHeight(Roof.Gable, 0, 8, 6, 20)).toBeCloseTo(20 - 6 * 0.35, 6);
    expect(bodyHeight(Roof.Kiosk, 0, 4, 4, 3)).toBeCloseTo(1.5, 6);
    expect(bodyHeight(Roof.Other, 0, 10, 10, 5)).toBeCloseTo(3.5, 6);
    // Not analysed: an outline without a roof.
    expect(bodyHeight(Roof.Gable, Flag.NotAnalyzed, 8, 6, 20)).toBe(20);
  });

  it("is the same function the opened building uses", () => {
    const city = sampleCity("tiny");
    for (let i = 0; i < city.nodeCount; i++) {
      const expected = city.kind[i] === 4 ? bodyHeight(city.roof[i]!, city.flags[i]!, city.lot[i * 4 + 2]!, city.lot[i * 4 + 3]!, city.height[i]!) : 0;
      expect(bodyHeightOf(city, i)).toBe(expected);
    }
  });

  it("adds a lantern for landmarks and a spire for capped heights", () => {
    expect(lanternHeight(0, 10, 10)).toBe(0);
    expect(lanternHeight(Flag.Landmark, 10, 10)).toBeCloseTo(3, 6);
    expect(lanternHeight(Flag.Landmark, 4, 20)).toBe(1.4);
    expect(lanternHeight(Flag.Landmark, 20, 20)).toBe(4.5);
    expect(spireHeight(0, 60)).toBe(0);
    expect(spireHeight(Flag.Spire, 60)).toBeCloseTo(13.2, 6);
    expect(spireHeight(Flag.Spire, 10)).toBe(6);
    expect(crownHeight(Flag.Spire | Flag.Landmark, 10, 10, 60)).toBeCloseTo(16.2, 6);
    expect(crownHeight(Flag.Spire | Flag.Landmark | Flag.NotAnalyzed, 10, 10, 60)).toBe(0);
  });

  it("lets the spire grow with the logarithm of how far the lines exceed the cap", () => {
    // Just above the cap: the proportion of old; every doubling a fifth of the capped height more.
    expect(spireHeight(Flag.Spire, 60, 1)).toBeCloseTo(13.2, 6);
    expect(spireHeight(Flag.Spire, 60, 2)).toBeCloseTo(60 * (SPIRE_SHARE + SPIRE_SHARE_PER_DOUBLING), 6);
    expect(spireHeight(Flag.Spire, 60, 4)).toBeCloseTo(60 * (SPIRE_SHARE + 2 * SPIRE_SHARE_PER_DOUBLING), 6);
    // SymbolGraphService of the large real solution: 17,781 lines at a cap of 810, about 22 times.
    const outlier = spireHeight(Flag.Spire, 60, 17781 / 810);
    expect(outlier).toBeGreaterThan(60);
    expect(outlier).toBeLessThan(60 * SPIRE_MAX_SHARE);
    // Monotone, and capped far out.
    let last = 0;
    for (const ratio of [1, 1.2, 1.5, 2, 3, 5, 8, 13, 21, 34]) {
      const h = spireHeight(Flag.Spire, 60, ratio);
      expect(h).toBeGreaterThan(last);
      last = h;
    }
    expect(spireHeight(Flag.Spire, 60, 1000)).toBeCloseTo(60 * SPIRE_MAX_SHARE, 6);
    // A ratio below 1, or none that makes sense, is the cap itself; a low building keeps the smallest spire.
    expect(spireHeight(Flag.Spire, 60, 0.5)).toBeCloseTo(13.2, 6);
    expect(spireHeight(Flag.Spire, 60, Number.NaN)).toBeCloseTo(13.2, 6);
    expect(spireHeight(Flag.Spire, 60, Infinity)).toBeCloseTo(13.2, 6);
    expect(spireHeight(Flag.Spire, 10, 2)).toBe(SPIRE_MIN);
    expect(spireHeight(Flag.Spire, 10, 8)).toBeCloseTo(10 * (SPIRE_SHARE + 3 * SPIRE_SHARE_PER_DOUBLING), 6);
    expect(spireHeight(0, 60, 8)).toBe(0);
    expect(spireHeight(Flag.Spire | Flag.NotAnalyzed, 60, 8)).toBe(0);
  });

  it("gives the tallest spires a wider foot from afar, so the greatest outlier stands out", () => {
    expect(spireFootPx(0, 60)).toBe(0);
    expect(spireFootPx(spireHeight(Flag.Spire, 60), 60)).toBeCloseTo(SPIRE_FOOT_PX, 6);
    // SymbolGraphService at AICB: 22 times the lines of the cap, a spire about as tall as the building.
    const outlier = spireFootPx(spireHeight(Flag.Spire, 60, 17781 / 810), 60);
    expect(outlier).toBeGreaterThan(SPIRE_FOOT_PX + 0.8 * SPIRE_FOOT_GROW_PX);
    expect(spireFootPx(spireHeight(Flag.Spire, 60, 1e6), 60)).toBeCloseTo(SPIRE_FOOT_PX + SPIRE_FOOT_GROW_PX, 6);
    // A low building with the lowest spire of all (6 m) is no outlier.
    expect(spireFootPx(SPIRE_MIN, 8)).toBeCloseTo(SPIRE_FOOT_PX, 6);
    expect(BUILDING_VERTEX).toContain("SPIRE_LOW_HEIGHT");
    // The shader has the same numbers.
    expect(BUILDING_VERTEX).toContain(`const float SPIRE_FOOT_GROW_PX = ${SPIRE_FOOT_GROW_PX.toFixed(2)};`);
  });

  it("reads the ratio of a capped building from its lines and the scale of the package", () => {
    const { city, buildings } = gridCity();
    const tower = buildings[0]![8]!; // 45 m
    const plain = buildings[0]![0]!;
    expect(spireRatio(city, tower)).toBe(1); // not capped
    city.flags[tower] = Flag.Spire;
    expect(spireRatio(city, tower)).toBe(1); // no lines, no scale
    city.metresPerLine = 45 / 900; // the cap is 900 lines
    expect(spireRatio(city, tower)).toBe(1); // still no lines
    city.lines = new Uint16Array(city.nodeCount);
    city.lines[tower] = 3600;
    city.lines[plain] = 100;
    expect(spireRatio(city, tower)).toBeCloseTo(4, 6);
    expect(spireRatio(city, plain)).toBe(1);
    expect(spireOf(city, tower)).toBeCloseTo(spireHeight(Flag.Spire, 45, 4), 6);
    expect(spireOf(city, plain)).toBe(0);
    // Lines saturate at 65,534 and never make the ratio fall below 1.
    city.lines[tower] = 10;
    expect(spireRatio(city, tower)).toBe(1);
    // The roof top and the crown know the ratio.
    city.lines[tower] = 3600;
    expect(roofTop(city, tower)).toBeCloseTo(45 + spireHeight(Flag.Spire, 45, 4), 5);
    expect(crownHeight(Flag.Spire, 6, 6, 45, 4)).toBeCloseTo(spireHeight(Flag.Spire, 45, 4), 6);
  });

  it("widens the foot of a tall spire, as the shader does", () => {
    expect(spireFoot(2, 2, 6)).toBe(0.5);
    expect(spireFoot(30, 20, 13.2)).toBeCloseTo(2, 6);
    expect(spireFoot(30, 20, 72)).toBeCloseTo(72 * 0.045, 6);
    expect(BUILDING_VERTEX).toContain("max(max(0.5, m * 0.1), iSpire * 0.045)");
    expect(BUILDING_VERTEX).toContain("h + crown + len * grow");
  });

  it("draws a spire from afar at least so long that the order of the outliers shows", () => {
    const just = spireHeight(Flag.Spire, 60); // just above the cap: 13.2 m
    const outlier = spireHeight(Flag.Spire, 60, 18241 / 800); // SymbolGraphService at AICB
    expect(spireRank(just, 60)).toBe(0);
    expect(spireRank(outlier, 60)).toBeGreaterThan(0.9);
    // Close up (many pixels per metre) nothing changes.
    expect(spireDrawnLength(outlier, 60, 10)).toBe(outlier);
    expect(spireDrawnLength(just, 60, 10)).toBe(just);
    // From afar (the overview of AICB: about 0.12 pixels per metre upwards) the outlier is a long needle, the spire just
    // above the cap stays short.
    const far = 0.12;
    const longPx = spireDrawnLength(outlier, 60, far) * far;
    const shortPx = spireDrawnLength(just, 60, far) * far;
    expect(longPx).toBeGreaterThan(SPIRE_LENGTH_PX + 0.8 * SPIRE_LENGTH_GROW_PX);
    expect(shortPx).toBeLessThan(SPIRE_LENGTH_PX + 0.5);
    expect(longPx).toBeGreaterThan(4 * shortPx);
    // Never more than SPIRE_STRETCH_MAX times its length, and never shorter than it is.
    expect(spireDrawnLength(outlier, 60, 1e-4)).toBeCloseTo(outlier * SPIRE_STRETCH_MAX, 6);
    expect(spireDrawnLength(outlier, 60, 0)).toBe(outlier);
    expect(spireDrawnLength(0, 60, far)).toBe(0);
    // The shader has the same numbers and the same square of the rank.
    expect(BUILDING_VERTEX).toContain(`const float SPIRE_LENGTH_GROW_PX = ${SPIRE_LENGTH_GROW_PX.toFixed(1)};`);
    expect(BUILDING_VERTEX).toContain("SPIRE_LENGTH_GROW_PX * rank * rank");
    expect(BUILDING_VERTEX).toContain("iSpire * SPIRE_STRETCH_MAX");
  });

  it("counts the battlements of a customs gate, which cover its roof", () => {
    expect(serviceCrown(BuildingForm.Customs, Roof.Flat, 0)).toBe(BATTLEMENTS);
    // No battlements on a roof that is not level, under the lantern of a landmark, or on an outline.
    expect(serviceCrown(BuildingForm.Customs, Roof.Gable, 0)).toBe(0);
    expect(serviceCrown(BuildingForm.Customs, Roof.Flat, Flag.Landmark)).toBe(0);
    expect(serviceCrown(BuildingForm.Customs, Roof.Flat, Flag.NotAnalyzed)).toBe(0);
    // What the other forms put on a roof leaves its middle free.
    for (const info of BUILDING_FORMS) if (info.form !== BuildingForm.Customs) expect(serviceCrown(info.form, Roof.Flat, 0)).toBe(0);
    const { city, buildings } = gridCity();
    const gate = buildings[0]![0]!;
    const plain = buildings[0]![1]!;
    city.form = new Uint8Array(city.nodeCount);
    city.form[gate] = BuildingForm.Customs;
    city.roof[gate] = Roof.Flat;
    city.flags[gate] = Flag.Spire;
    expect(roofTop(city, gate)).toBeCloseTo(city.height[gate]! + BATTLEMENTS + spireHeight(Flag.Spire, city.height[gate]!), 5);
    expect(roofTop(city, plain)).toBe(city.height[plain]);
    // The shader lifts the spire by the same amount.
    expect(BUILDING_VERTEX).toContain(`crown = ${BATTLEMENTS};`);
    expect(BUILDING_VERTEX).toContain(`s = vec3(w + 0.3, ${BATTLEMENTS}, d + 0.3);`);
  });

  it("knows the highest point of every building of a package", () => {
    const { city, buildings, districts } = gridCity();
    const plain = buildings[0]![0]!;
    const crowned = buildings[0]![8]!;
    city.flags[crowned] = Flag.Landmark | Flag.Spire;
    expect(roofTop(city, plain)).toBe(city.height[plain]);
    expect(roofTop(city, crowned)).toBeCloseTo(45 + 1.8 + 45 * 0.22, 4);
    expect(roofTop(city, districts[0]!)).toBe(0);
  });
});

describe("building form of a node", () => {
  it("reads form, doors and certainty from the package", () => {
    const { city, buildings } = gridCity();
    const b = buildings[0]![0]!;
    city.form = new Uint8Array(city.nodeCount);
    city.traits = new Uint8Array(city.nodeCount);
    city.form[b] = BuildingForm.Warehouse;
    city.traits[b] = packTraits(2, true);
    expect(formOf(city, b)).toBe(BuildingForm.Warehouse);
    expect(doorsAt(city, b)).toBe(2);
    expect(isGuessed(city, b)).toBe(true);
    expect(doorsAt(city, buildings[0]![1]!)).toBe(0);
    expect(isGuessed(city, buildings[0]![1]!)).toBe(false);
  });

  it("falls back to the roof for a package without the columns", () => {
    const { city, buildings } = gridCity();
    const [a, b, c, d] = buildings[0]! as [number, number, number, number];
    city.roof[a] = Roof.Truss;
    city.roof[b] = Roof.Kiosk;
    city.roof[c] = Roof.Gable;
    city.roof[d] = Roof.Flat;
    expect([a, b, c, d].map((i) => formOf(city, i))).toEqual([BuildingForm.Frame, BuildingForm.Kiosk, BuildingForm.House, BuildingForm.Office]);
    expect(doorsAt(city, a)).toBe(1);
    expect(isGuessed(city, a)).toBe(false);
  });

  it("draws every form of core as itself, and an office for a value beyond the shaders", () => {
    // All seventeen forms have their own building: the eleven technical ones and the six public services.
    for (const info of BUILDING_FORMS) expect(drawnForm(info.form)).toBe(info.form);
    expect(Object.keys(STAND_IN_FORMS)).toEqual([]);
    for (const f of [BuildingForm.Police, BuildingForm.Fire, BuildingForm.Hospital, BuildingForm.Post, BuildingForm.Power, BuildingForm.Customs]) expect(isPublicService(f)).toBe(true);
    // A value of a newer layout becomes an office.
    for (const unknown of [17, 255, -1, 2.5, Number.NaN]) expect(drawnForm(unknown)).toBe(BuildingForm.Office);
  });

  it("keeps the forms of the shaders in step with core", () => {
    // The shaders name every form by its key and number, in both stages, and have a facade for each.
    for (const source of [BUILDING_VERTEX, BUILDING_FRAGMENT]) {
      for (const info of BUILDING_FORMS) expect(source).toContain(`const int FORM_${info.key.toUpperCase()} = ${info.form};`);
      expect(source.match(/const int FORM_[A-Z]+ = \d+;/g)).toHaveLength(BUILDING_FORMS.length);
    }
    expect(BUILDING_FRAGMENT).toContain(`const vec4 FACADE[${BUILDING_FORMS.length}] = vec4[${BUILDING_FORMS.length}](`);
    expect(BUILDING_FRAGMENT).toContain(`FACADE[min(form, ${BUILDING_FORMS.length - 1})]`);
    expect(BUILDING_FRAGMENT).not.toContain("FACADE[min(form, 10)]");
  });
});
