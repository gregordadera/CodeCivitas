/**
 * "Changed together" in the window (`app/together.ts`): the section of the card, and the arcs that must not read as
 * code relations. All names are invented.
 */
import { afterEach, describe, expect, it } from "vitest";
import { buildCity, churnState, Flag, type CityChurn, type CityPackage, type CityTogether } from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { setLocale } from "../src/i18n/i18n.js";
import {
  paintTogether,
  TOGETHER_ARCS_MAX,
  TOGETHER_CARD_ROWS,
  togetherCard,
  togetherHostLine,
  togetherLegend,
  togetherPartners,
} from "../src/app/together.js";
import { ARC_KIND_COLORS } from "../src/render/arc-style.js";
import { arcStrokes } from "../src/render/three/arcs.js";
import { NodeState } from "../src/render/types.js";

const city: CityPackage = buildCity(generateModel({ types: 300, seed: 4 })).city;
const buildings: number[] = [];
for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === 4 && !(city.flags[i]! & (Flag.Test | Flag.Generated))) buildings.push(i);
const [me, ...others] = buildings as [number, ...number[]];
const name = (i: number) => `Type${i}`;

const together = (partners: number, extra: Partial<CityTogether> = {}): CityTogether => ({
  pairs: others.slice(0, partners).map((other, k) => ({ a: me, b: other, shared: 40 - k, ofA: 50, ofB: 41 })),
  counted: 200,
  large: 0,
  minShared: 5,
  minDegree: 0.3,
  maxFiles: 30,
  tests: 0,
  linked: 0,
  hosted: [],
  ...extra,
});

const churnWith = (t: CityTogether): CityChurn => ({
  ...churnState(city, "pending"),
  info: { ...churnState(city, "pending").info, state: "ready", from: "2025-11-29T00:00:00.000Z", headAt: "2026-11-29T09:00:00.000Z" },
  together: t,
});

afterEach(() => setLocale("en"));

describe("the card", () => {
  it("names the partners with their common commits and the days, as a hint", () => {
    const t = together(2);
    t.pairs[0] = { ...t.pairs[0]!, via: others[5]!, viaCount: 3, partial: true };
    const card = togetherCard(city, churnWith(t), false, me, name)!;
    expect(card.summary).toBe("Often committed together, no code relation found: 2");
    expect(card.rows[0]).toMatchObject({ node: others[0], text: `Type${others[0]}: 40 commits together` });
    expect(card.rows[0]!.detail).toBe(`Changed in 50 commits here, 41 there · both have a relation with Type${others[5]} and 2 more · relations of one of the two are incomplete: a link may be missing from the analysis`);
    expect(card.period).toBe("Commits Nov 29, 2025 to Nov 29, 2026. A hint, not a dependency.");
    expect(card.title).toContain("not a dependency");
    expect(card.more).toBeNull();
    setLocale("de");
    expect(togetherCard(city, churnWith(t), false, me, name)!.summary).toBe("Oft zusammen committet, keine Code-Beziehung gefunden: 2");
  });

  it("lists a few rows and counts the rest", () => {
    const card = togetherCard(city, churnWith(together(9)), false, me, name)!;
    expect(card.rows).toHaveLength(TOGETHER_CARD_ROWS);
    expect(card.more).toBe(`${9 - TOGETHER_CARD_ROWS} more`);
  });

  it("says nothing while the history is not this city's", () => {
    expect(togetherCard(city, null, false, me, name)).toBeNull();
    expect(togetherCard(city, churnState(city, "pending"), false, me, name)).toBeNull();
    // Columns carried over from the city before: their node numbers are not these.
    expect(togetherCard(city, churnWith(together(2)), true, me, name)).toBeNull();
    expect(togetherPartners(city, churnWith(together(2)), false, 0)).toEqual([]);
  });

  it("points from a type that shares its file to the one compared for it, when that has partners", () => {
    const child = others[8]!;
    const t = together(2, { hosted: [child, me, others[6]!, others[7]!] });
    expect(togetherHostLine(city, churnWith(t), false, child, name)).toEqual({ node: me, text: `Changed together: this type shares its file with Type${me}; the commits of the file are compared there.` });
    expect(togetherHostLine(city, churnWith(t), false, others[6]!, name)).toBeNull();
    expect(togetherHostLine(city, churnWith(t), false, me, name)).toBeNull();
  });
});

describe("the arcs", () => {
  const partners = togetherPartners(city, churnWith(together(3)), false, me);
  const paint = paintTogether(city, me, partners, name)!;

  it("differ from code relations: dotted, white, as wide at both ends, and alone", () => {
    expect(paint.arcs).toHaveLength(3);
    for (const arc of paint.arcs) {
      expect(arc).toMatchObject({ from: me, pattern: "dotted", even: true, color: "#ffffff" });
      expect(Object.values(ARC_KIND_COLORS)).not.toContain(arc.color);
    }
    expect(arcStrokes(paint.arcs)[0]).toMatchObject({ dotted: true, even: true });
    expect(paint.arcs[0]!.width).toBeGreaterThan(paint.arcs[2]!.width!);
    expect(paint).toMatchObject({ mode: "network", daylight: "dusk", colors: null, incoming: 0, outgoing: 0 });
    expect(paint.labels.map((l) => l.text)).toContain(`Type${others[0]}: 40 commits together`);
    expect(togetherLegend()[0]).toMatchObject({ swatch: "dotted", text: "dotted white: committed together, not a code relation" });
  });

  it("dims the rest of the city and keeps the type and its partners", () => {
    expect(paint.states![me]).toBe(0);
    expect(paint.states![others[0]!]).toBe(NodeState.Highlighted);
    expect(paint.states![others[9]!]! & NodeState.Dimmed).toBeTruthy();
    expect(paint.states![city.parent[me]!]).toBe(0);
  });

  it("draws at most a dozen, and none without a partner", () => {
    const many = paintTogether(city, me, togetherPartners(city, churnWith(together(20)), false, me), name)!;
    expect(many.arcs).toHaveLength(TOGETHER_ARCS_MAX);
    expect(many.truncated).toBe(true);
    expect(paintTogether(city, me, [], name)).toBeNull();
  });
});
