import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EDGE_KINDS } from "@codecivitas/core";
import { RELATION_COLORS } from "../src/app/relations.js";
import { ARC_DAY_INK, ARC_KIND_COLORS, ARC_NIGHT_INK, arcInk } from "../src/render/arc-style.js";
import { hasNightWindows, isReferenced } from "../src/render/building-shape.js";
import {
  daylightAxes,
  daylightOf,
  DEEP_DUSK,
  isAsking,
  isDark,
  timeOfDay,
  windowGlow,
  type Appearance,
  type LensLight,
} from "../src/render/daylight.js";
import { RAMP_STOPS } from "../src/render/lens-ramp.js";
import { NIGHT_TONE, nightTone, TOWN, TOWN_DUSK, TOWN_NIGHT, townColor, townRgb } from "../src/render/town-colors.js";
import type { Daylight } from "../src/render/types.js";
import { DUSK, DUSK_LAND as DUSK_GROUND } from "../src/render/three/dusk.js";
import { deepDusk } from "../src/render/three/theme.js";
import { gridCity } from "./helpers.js";

const linear = (hex: string): number[] =>
  [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
const luminance = (hex: string) => {
  const [r, g, b] = linear(hex);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
const hex = (rgb: readonly number[]) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

describe("times of day", () => {
  it("combines appearance and lens: day and dusk in light mode, night and deep dusk in dark mode", () => {
    const table: [Appearance, LensLight, Daylight][] = [
      ["light", "day", "day"],
      ["light", "dusk", "dusk"],
      ["dark", "day", "night"],
      ["dark", "dusk", "deep-dusk"],
    ];
    for (const [appearance, lens, daylight] of table) expect(timeOfDay(appearance, lens), `${appearance} × ${lens}`).toBe(daylight);
    // Four different pictures: none of the cells falls together with another.
    expect(new Set(table.map(([a, l]) => timeOfDay(a, l))).size).toBe(4);
  });

  it("splits a time of day into the two numbers the shaders mix with, and back", () => {
    expect(daylightAxes("day")).toEqual({ night: 0, dusk: 0 });
    expect(daylightAxes("dusk")).toEqual({ night: 0, dusk: 1 });
    expect(daylightAxes("night")).toEqual({ night: 1, dusk: 0 });
    expect(daylightAxes("deep-dusk")).toEqual({ night: 1, dusk: 1 });
    for (const daylight of ["day", "dusk", "night", "deep-dusk"] as const) expect(daylightOf(daylightAxes(daylight))).toBe(daylight);
    // Half way through a transition the target counts.
    expect(daylightOf({ night: 0.8, dusk: 0.2 })).toBe("night");
  });

  it("keeps looking and asking apart in both modes", () => {
    expect(isAsking("day")).toBe(false);
    expect(isAsking("night")).toBe(false);
    expect(isAsking("dusk")).toBe(true);
    expect(isAsking("deep-dusk")).toBe(true);
    expect(isDark("day")).toBe(false);
    expect(isDark("dusk")).toBe(false);
    expect(isDark("night")).toBe(true);
    expect(isDark("deep-dusk")).toBe(true);
    // A change of the appearance moves one number, a change of the lens the other.
    expect(daylightAxes(timeOfDay("dark", "day")).dusk).toBe(daylightAxes(timeOfDay("light", "day")).dusk);
    expect(daylightAxes(timeOfDay("dark", "dusk")).night).toBe(daylightAxes(timeOfDay("dark", "day")).night);
  });

  it("lights windows at night only: not by day, not under a lens", () => {
    expect(windowGlow(0, 0)).toBe(0);
    expect(windowGlow(1, 0)).toBe(1);
    expect(windowGlow(0, 1)).toBe(0);
    expect(windowGlow(1, 1)).toBe(0);
    expect(windowGlow(0.5, 0)).toBeCloseTo(0.5);
    expect(windowGlow(1, 0.25)).toBeCloseTo(0.75);
    expect(windowGlow(3, -1)).toBe(1);
  });
});

describe("the colours of the night", () => {
  // The ground of the three times of day a lens-less or lens view stands on.
  const DUSK_LAND = hex(DUSK_GROUND.hour.map((v) => v * 255));
  const DEEP_LAND = hex(DUSK_GROUND.deep.map((v) => v * 255 * DEEP_DUSK));
  const nightGround = ["meadow", "street", "paving", "park", "cityGreen"] as const;

  it("grades darker and cooler, and never to black", () => {
    expect(nightTone([255, 255, 255]).every((v) => v < 200)).toBe(true);
    expect(nightTone([0, 0, 0]).every((v) => v > 0)).toBe(true);
    const [r, , b] = nightTone([200, 200, 200]);
    expect(b).toBeGreaterThan(r);
    // The hue stays: what was the reddest is still the reddest.
    const red = nightTone([214, 96, 77]);
    expect(red[0]).toBeGreaterThan(red[1]);
    expect(red[0]).toBeGreaterThan(red[2]);
    expect(NIGHT_TONE.mul.every((m) => m > 0 && m < 1)).toBe(true);
  });

  it("has a night colour for all ground, darker than by day", () => {
    for (const key of [...nightGround, "water", "path", "plaza", "gravel"] as const) {
      expect(TOWN_NIGHT[key], key).toBeDefined();
      expect(luminance(townColor(key, true)), key).toBeLessThan(luminance(townColor(key)) / 3);
    }
    expect(townColor("park")).toBe(TOWN.park);
    // No colour of its own at night: graded like the building it is drawn on.
    expect(townColor("door", true)).toBe(hex(nightTone(townRgb(TOWN.door))));
    // The light in a window is the one thing the night does not darken.
    expect(townColor("windowLit", true)).toBe(TOWN.windowLit);
  });

  it("keeps the night readable: districts lighter than streets, streets lighter than the land, water apart", () => {
    expect(luminance(townColor("paving", true))).toBeGreaterThan(luminance(townColor("street", true)));
    expect(luminance(townColor("street", true))).toBeGreaterThan(luminance(townColor("meadow", true)));
    expect(contrast(townColor("water", true), townColor("meadow", true))).toBeGreaterThan(1.4);
    // A building in a mid project colour stands out from the paving it stands on.
    expect(contrast(hex(nightTone([107, 143, 181])), townColor("paving", true))).toBeGreaterThan(1.5);
  });

  it("is darker than the day and lighter than the dusk; the dusk of dark mode is deeper still", () => {
    expect(luminance(townColor("meadow", true))).toBeLessThan(luminance(TOWN.meadow) / 10);
    expect(luminance(townColor("paving", true))).toBeGreaterThan(luminance(DUSK_LAND) * 2);
    expect(DEEP_DUSK).toBeLessThan(1);
    expect(luminance(DEEP_LAND)).toBeLessThan(luminance(DUSK_LAND));
    // From the night to its dusk the ground loses most of its light: "asking" reads at a glance.
    expect(luminance(DEEP_LAND)).toBeLessThan(luminance(townColor("paving", true)) / 4);
  });

  it("tells the blue hour of light mode from the deep dusk of dark mode, and keeps the lens readable on both", () => {
    // Hue: the blue hour is blue, the deep dusk nearly grey; and the deep dusk is darker.
    const chroma = (c: string) => {
      const [r, g, b] = townRgb(c);
      return Math.max(r, g, b) - Math.min(r, g, b);
    };
    for (const c of [DUSK.sky, DUSK_LAND, TOWN_DUSK.water]) expect(chroma(c), c).toBeGreaterThan(20);
    for (const c of [DUSK.deepSky, DEEP_LAND, deepDusk(TOWN_DUSK.water)]) expect(chroma(c), c).toBeLessThan(10);
    expect(luminance(DEEP_LAND)).toBeLessThan(luminance(DUSK_LAND) * 0.6);
    expect(luminance(DUSK.deepSky)).toBeLessThan(luminance(DUSK.sky) * 0.5);
    // The weakest colour of a lens that means something (tier 2) stands out from the ground of both.
    for (const ground of [DUSK_LAND, DEEP_LAND]) expect(contrast(RAMP_STOPS[2]!, ground), ground).toBeGreaterThan(2.5);
  });

  it("shows a lit window clearly on any graded wall, and well below white", () => {
    for (const wall of [[107, 143, 181], [127, 174, 138], [200, 120, 110], [190, 170, 90], [40, 40, 44]]) {
      expect(contrast(TOWN.windowLit, hex(nightTone(wall))), String(wall)).toBeGreaterThan(2.5);
    }
    expect(luminance(TOWN.windowLit)).toBeLessThan(0.62);
  });

  it("draws the main connections as quiet ink that still shows on the night ground", () => {
    expect(arcInk(false)).toBe(ARC_DAY_INK);
    expect(arcInk(true)).toBe(ARC_NIGHT_INK);
    for (const key of nightGround) expect(contrast(ARC_NIGHT_INK, townColor(key, true)), key).toBeGreaterThan(3);
    // Quiet: no brighter against the night than the day ink is against the day.
    expect(contrast(ARC_NIGHT_INK, townColor("meadow", true))).toBeLessThan(contrast(ARC_DAY_INK, TOWN.meadow) * 1.35);
  });

  it("lets the colours of the lens stand out on the deeper dusk at least as well as on the dusk", () => {
    const colours = [...EDGE_KINDS.map((k) => ARC_KIND_COLORS[k]), ...Object.values(RELATION_COLORS)];
    for (const colour of colours) {
      expect(contrast(colour, DEEP_LAND), colour).toBeGreaterThanOrEqual(contrast(colour, DUSK_LAND));
      expect(contrast(colour, DEEP_LAND), colour).toBeGreaterThan(4.5);
    }
  });
});

describe("lit windows", () => {
  it("are on for a building other types refer to, and off for every other node", () => {
    const { city, buildings, districts, cities } = gridCity();
    city.fanIn = new Uint16Array(city.nodeCount);
    const [used, unused, heavy] = [buildings[0]![0]!, buildings[0]![1]!, buildings[1]![0]!];
    city.fanIn[used] = 1;
    city.fanIn[heavy] = 400;
    city.fanIn[districts[0]!] = 9; // not a building: the column means nothing there
    expect(isReferenced(city, used)).toBe(true);
    expect(isReferenced(city, heavy)).toBe(true);
    expect(isReferenced(city, unused)).toBe(false);
    expect(isReferenced(city, districts[0]!)).toBe(false);
    expect(isReferenced(city, cities[0]!)).toBe(false);
    expect(hasNightWindows(city)).toBe(true);
  });

  it("stay off in a package that does not know who refers to whom", () => {
    const { city, buildings } = gridCity();
    expect(city.fanIn).toBeUndefined();
    expect(isReferenced(city, buildings[0]![0]!)).toBe(false);
    expect(hasNightWindows(city)).toBe(false);
    expect(hasNightWindows(null)).toBe(false);
  });
});

describe("interface colours of the window page", () => {
  const html = readFileSync(new URL("../window/index.html", import.meta.url), "utf8");
  /** The variables of one rule of the style sheet. */
  const block = (selector: string): Record<string, string> => {
    const at = html.indexOf(`\n      ${selector} {`);
    expect(at, selector).toBeGreaterThan(0);
    const body = html.slice(html.indexOf("{", at) + 1, html.indexOf("}", at));
    const out: Record<string, string> = {};
    for (const m of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) out[m[1]!] = m[2]!.trim();
    return out;
  };
  const light = block(":root");
  const dark = { ...light, ...block(":root.dark,\n      body.dusk") };
  const night = { ...dark, ...block(":root.dark") };
  const dusk = { ...dark, ...block("body.dusk") };
  const deep = { ...dark, ...block(":root.dark body.dusk") };
  const sets = { light, dark, night, dusk, deep };

  /** "#rrggbb", or "rgb(r g b / a)" laid over `under`. */
  const solid = (value: string, under: string): string => {
    if (value.startsWith("#")) return value;
    const m = /rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)/.exec(value);
    if (!m) throw new Error(`cannot read the colour ${value}`);
    const a = Number(m[4]);
    const below = townRgb(under);
    return hex([1, 2, 3].map((k) => Number(m[k]) * a + below[k - 1]! * (1 - a)));
  };

  it("defines every colour once per set, and the same names in all sets", () => {
    for (const [name, set] of Object.entries(sets)) {
      for (const key of ["--bg", "--panel", "--panel-solid", "--line", "--fg", "--muted", "--accent", "--accent-text", "--accent-soft", "--hover", "--button", "--veil", "--scrim"]) {
        expect(set[key], `${name} ${key}`).toBeTruthy();
      }
    }
    // The dark sets are the dark of the interface at any time of day: no fifth set scattered over the rules.
    expect(html.match(/--panel-solid:/g)).toHaveLength(4);
  });

  it("reads with WCAG AA on every panel: text, muted text and the accent as text", () => {
    for (const [name, set] of Object.entries(sets)) {
      const grounds = [set["--panel-solid"]!, set["--button"]!, set["--hover"]!, set["--accent-soft"]!];
      for (const ground of grounds) {
        expect(contrast(set["--fg"]!, ground), `${name}: text on ${ground}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(set["--muted"]!, ground), `${name}: muted on ${ground}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(set["--accent-text"]!, ground), `${name}: accent text on ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("still reads where a translucent panel lies over the brightest and the darkest of the city", () => {
    const worst: Record<string, string[]> = {
      // Day: dark buildings and the dusk of light mode behind a light or a dark panel.
      light: ["#27313c", TOWN.paving],
      dark: [TOWN.windowLit, "#fff5e0", "#0d131c"],
      night: [TOWN.windowLit, "#ff7a00", townColor("meadow", true)],
      dusk: ["#fff5e0", RELATION_COLORS.dependency, DUSK.sky, "#fdf07a"],
      deep: ["#fff5e0", RELATION_COLORS.dependency, DUSK.deepSky],
    };
    for (const [name, set] of Object.entries(sets)) {
      for (const under of worst[name]!) {
        const ground = solid(set["--panel"]!, under);
        expect(contrast(set["--fg"]!, ground), `${name}: text over ${under}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(set["--muted"]!, ground), `${name}: muted over ${under}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("uses the dark syntax colours of the code panel whenever the interface is dark", () => {
    expect(html).toMatch(/:root\.dark #code \.tx > \*,\s*body\.dusk #code \.tx > \* \{\s*color: var\(--d, inherit\);/);
  });
});
