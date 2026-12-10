/**
 * The sceneries as the view draws them: colours that stay readable (measured as CIE76 distances, as for the kinds of
 * parks), the same ground, ways and trees in every scenery, the dusk of a lens untouched, the words in both languages,
 * and the 2D map and the mini map in the colours of the scenery.
 */

import { afterEach, describe, expect, it } from "vitest";
import { Vector3 } from "three";
import { Crossing, DEFAULT_SCENERY, Landscape, LANDSCAPE_TEXT, landscapeAreas, SCENERIES, type Scenery } from "@codecivitas/core";
import { setLocale } from "../src/i18n/i18n.js";
import {
  BORDER_WORDS_DE,
  CROSSING_TEXT_DE,
  CROSSING_TEXT_L,
  crossingTextDe,
  LANDSCAPE_TEXT_DE,
  LANDSCAPE_TEXT_L,
  landscapeTextDe,
  SCENERY_TEXT_DE,
  sceneryLine,
  sceneryName,
} from "../src/i18n/core/landscape.js";
import { flatLight, hexOf, landColor, outsideColor, surfaceColor, themeColor } from "../src/render/flat/flat-paint.js";
import { MeshBuild } from "../src/render/land-mesh.js";
import { buildLandScene } from "../src/render/land-scene.js";
import { Ground, mountainMesh, scatterForest } from "../src/render/landscape.js";
import { FAMILY_MAP_COLORS, parkMapColor, ParkFamily } from "../src/render/park-kinds.js";
import { activeScenery, SCENERY_LOOKS, setActiveScenery } from "../src/render/scenery.js";
import { SwitchingRenderer, type CountingRenderer } from "../src/render/switch-renderer.js";
import { themePair, THEME, THEME_NIGHT } from "../src/render/theme-data.js";
import { forestTreeModel } from "../src/render/three/life.js";
import { ThemeColors } from "../src/render/three/theme.js";
import { FOREST_COLORS, LAND_COLORS, landPair, ROCK_COLORS, SCENERY_LAND_KEYS, TOWN, TOWN_NIGHT, townColor, townRgb, TREE_COLORS } from "../src/render/town-colors.js";
import { landColor as keyColor, landKey, landLegend } from "../src/ui/land-key.js";
import { drawGreens, drawLandscape, minimapBackground, minimapFrame, type MinimapPaint } from "../src/ui/minimap.js";
import { buildGreens } from "../src/render/greens.js";
import { scatterTrees } from "../src/render/scatter.js";
import { scenerySamples } from "../src/ui/scenery-notice.js";
import { gridCity, sampleCity } from "./helpers.js";

afterEach(() => {
  setActiveScenery(DEFAULT_SCENERY);
  setLocale("en");
});

/** CIE76 distance of two "#rrggbb" colours. */
function deltaE(a: string, b: string): number {
  const lab = (hex: string) => {
    const [r, g, bl] = townRgb(hex).map((v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const x = f((0.4124 * r + 0.3576 * g + 0.1805 * bl) / 0.95047);
    const y = f(0.2126 * r + 0.7152 * g + 0.0722 * bl);
    const z = f((0.0193 * r + 0.1192 * g + 0.9505 * bl) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  };
  const p = lab(a);
  const q = lab(b);
  return Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!);
}

const TIMES = [false, true];
const when = (night: boolean) => (night ? "night" : "day");
const of = (pair: { day: string; night: string }, night: boolean) => (night ? pair.night : pair.day);

describe("the default scenery", () => {
  it("is the landscape as it was: the colours of the town and of the land as they are", () => {
    expect(SCENERY_LOOKS.woodland.theme).toEqual({});
    expect(SCENERY_LOOKS.woodland.land).toEqual({});
    for (const night of TIMES) {
      expect(townColor("meadow", night, "woodland")).toBe(night ? TOWN_NIGHT.meadow : TOWN.meadow);
      expect(townColor("water", night, "woodland")).toBe(night ? TOWN_NIGHT.water : TOWN.water);
      expect(themeColor("sky", night, "woodland")).toBe(night ? THEME_NIGHT.sky : THEME.sky);
    }
    for (const key of Object.keys(LAND_COLORS) as (keyof typeof LAND_COLORS)[]) expect(landPair(key, "woodland")).toBe(LAND_COLORS[key]);
    expect(FOREST_COLORS).toEqual([[92, 128, 90], [104, 136, 96], [84, 118, 92], [114, 140, 100]]);
    expect(ROCK_COLORS).toEqual([[158, 162, 148], [166, 164, 154], [186, 184, 174]]);
    expect(SCENERY_LOOKS.woodland.sheen).toEqual({ day: "#eef2f6", night: "#4f6a86" });
    // Where nobody names a scenery, the window's applies, and that starts as the default.
    expect(activeScenery()).toBe(DEFAULT_SCENERY);
    expect(townColor("meadow")).toBe(TOWN.meadow);
  });
});

describe("the colours of a scenery", () => {
  it("are complete: every other scenery has its own open land, water, sky and grounds, as six-digit colours", () => {
    for (const s of SCENERIES) {
      if (s === DEFAULT_SCENERY) continue;
      const look = SCENERY_LOOKS[s];
      // The plain green of a city is the scenery's own only where it has one (winter), and then green and trees together.
      const own = Object.keys(look.theme).filter((k) => k !== "park" && k !== "cityGreen");
      expect(own.sort(), s).toEqual(["meadow", "sky", "skyTop", "water"]);
      expect("park" in look.theme, s).toBe("cityGreen" in look.theme);
      expect("park" in look.theme, s).toBe(look.cityTrees !== undefined);
      if (look.cityTrees) expect(look.cityTrees.length, s).toBe(TREE_COLORS.length);
      expect(Object.keys(look.land).sort(), s).toEqual([...SCENERY_LAND_KEYS].sort());
      for (const pair of [...Object.values(look.theme), ...Object.values(look.land), look.sheen]) {
        expect(pair.day).toMatch(/^#[0-9a-f]{6}$/);
        expect(pair.night).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
    for (const key of SCENERY_LAND_KEYS) expect(key in LAND_COLORS).toBe(true);
  });

  it("leave alone what carries a meaning of its own: ways, warnings, the harbour, fog, and everything inside a city", () => {
    const kept = (Object.keys(LAND_COLORS) as (keyof typeof LAND_COLORS)[]).filter((k) => !(SCENERY_LAND_KEYS as readonly string[]).includes(k));
    expect(kept).toEqual(expect.arrayContaining(["road", "deck", "marking", "ferry", "wood", "warn", "warnCycle", "quay", "plot", "fog", "barrier"]));
    for (const s of SCENERIES) {
      for (const key of kept) expect(landPair(key, s), `${s} ${key}`).toBe(LAND_COLORS[key]);
      for (const night of TIMES) {
        for (const key of ["street", "paving", "path", "plaza", "gravel", "window", "door", "runway", "apron"] as const) {
          expect(townColor(key, night, s), `${s} ${key}`).toBe(townColor(key, night, "woodland"));
        }
      }
    }
  });

  it("keep the borders apart by day and at night, at least as far as a limit that the default scenery meets too", () => {
    // [a, b, least distance by day, at night]. The belt and the water lie against the land and against each other,
    // the mountains against the land, a city (its street level) against the land and against its belt.
    const limits: [string, string, number, number][] = [
      ["land", "belt", 15, 6],
      ["land", "water", 25, 13],
      ["land", "rock", 12, 5],
      ["belt", "water", 20, 15],
      ["land", "street", 15, 8],
      ["belt", "street", 12, 8],
      ["coast", "sea", 20, 12],
    ];
    for (const s of SCENERIES) {
      for (const night of TIMES) {
        const colour: Record<string, string> = {
          land: townColor("meadow", night, s),
          water: townColor("water", night, s),
          belt: of(landPair("forest", s), night),
          rock: of(landPair("rock", s), night),
          coast: of(landPair("sand", s), night),
          sea: of(landPair("sea", s), night),
          street: townColor("street", night, s),
        };
        for (const [a, b, day, dark] of limits) {
          expect(deltaE(colour[a]!, colour[b]!), `${s} ${when(night)}: ${a} / ${b}`).toBeGreaterThanOrEqual(night ? dark : day);
        }
      }
    }
  });

  it("keep the tones of the kinds of parks as they are, and apart from the belt and the water of every scenery", () => {
    const families = (Object.keys(FAMILY_MAP_COLORS).map(Number) as ParkFamily[]).filter((f) => FAMILY_MAP_COLORS[f] !== null);
    expect(families.length).toBeGreaterThanOrEqual(6);
    for (const s of SCENERIES) {
      setActiveScenery(s);
      for (const night of TIMES) {
        for (const f of families) {
          // The tone itself does not follow the scenery …
          expect(parkMapColor(f, night)).toBe(FAMILY_MAP_COLORS[f]![when(night)]);
          // … and never reads as water; by day never as the belt around the city either.
          expect(deltaE(parkMapColor(f, night), townColor("water", night, s)), `${s} ${when(night)} family ${f} / water`).toBeGreaterThanOrEqual(night ? 14 : 20);
          if (!night) expect(deltaE(parkMapColor(f, night), of(landPair("forest", s), night)), `${s} family ${f} / belt`).toBeGreaterThanOrEqual(7);
        }
        // The plain green of a park is the green of the woodland in every scenery but the winter, which frosts it.
        if (s === "winter") expect(townColor("park", night)).not.toBe(townColor("park", night, "woodland"));
        else expect(townColor("park", night)).toBe(townColor("park", night, "woodland"));
      }
    }
  });

  it("show at night a land darker than by day and never brighter than the paving of a district", () => {
    const light = (hex: string) => {
      const [r, g, b] = townRgb(hex);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (const s of SCENERIES) {
      expect(light(townColor("meadow", true, s)), s).toBeLessThan(light(townColor("meadow", false, s)) * 0.35);
      expect(light(townColor("meadow", true, s)), s).toBeLessThanOrEqual(light(townColor("paving", true, s)));
    }
  });
});

describe("the green of a city in a scenery", () => {
  const families = (Object.keys(FAMILY_MAP_COLORS).map(Number) as ParkFamily[]).filter((f) => FAMILY_MAP_COLORS[f] !== null);
  const chroma = (hex: string) => {
    const c = townRgb(hex);
    return Math.max(...c) - Math.min(...c);
  };

  it("is the green of the woodland in the woodland and the south, by day and at night", () => {
    for (const s of ["woodland", "south"] as const) {
      expect(SCENERY_LOOKS[s].cityTrees, s).toBeUndefined();
      for (const night of TIMES) {
        expect(townColor("park", night, s)).toBe(night ? TOWN_NIGHT.park : TOWN.park);
        expect(townColor("cityGreen", night, s)).toBe(night ? TOWN_NIGHT.cityGreen : TOWN.cityGreen);
      }
    }
  });

  it("is frosted in winter: another green than the woodland's, paler in hue, and still a green", () => {
    for (const night of TIMES) {
      for (const key of ["park", "cityGreen"] as const) {
        const winter = townColor(key, night, "winter");
        const woodland = townColor(key, night, "woodland");
        expect(deltaE(winter, woodland), `${key} ${when(night)}`).toBeGreaterThanOrEqual(night ? 4 : 8);
        // Slightly muted, not grey: less colourful than the woodland's, green the strongest channel.
        expect(chroma(winter), `${key} ${when(night)}`).toBeLessThan(chroma(woodland));
        expect(chroma(winter), `${key} ${when(night)}`).toBeGreaterThanOrEqual(night ? 8 : 15);
        const [r, g, b] = townRgb(winter);
        expect(g).toBeGreaterThan(Math.max(r, b));
      }
    }
  });

  it("keeps every kind of park as far from the green as in the woodland, and the green apart from the snow, the belt and the street", () => {
    for (const s of SCENERIES) {
      for (const night of TIMES) {
        const park = townColor("park", night, s);
        const city = townColor("cityGreen", night, s);
        for (const f of families) {
          const tone = parkMapColor(f, night, s);
          // The limits of the kinds among themselves (`park-kinds.test.ts`): the plain green is a kind too (no meaning).
          expect(deltaE(tone, park), `${s} ${when(night)} family ${f} / park`).toBeGreaterThanOrEqual(night ? 7 : 11);
          // … and the tones stay near the green.
          expect(deltaE(tone, park), `${s} ${when(night)} family ${f} near the green`).toBeLessThan(night ? 40 : 45);
        }
        expect(parkMapColor(ParkFamily.Neutral, night, s)).toBe(park);
        expect(deltaE(park, city), `${s} ${when(night)}: park / city green`).toBeGreaterThanOrEqual(night ? 4 : 6);
        expect(deltaE(park, townColor("meadow", night, s)), `${s} ${when(night)}: park / land`).toBeGreaterThanOrEqual(night ? 8 : 15);
        expect(deltaE(city, townColor("meadow", night, s)), `${s} ${when(night)}: city green / land`).toBeGreaterThanOrEqual(night ? 7 : 7.5);
        expect(deltaE(park, townColor("street", night, s)), `${s} ${when(night)}: park / street`).toBeGreaterThanOrEqual(night ? 8 : 15);
        expect(deltaE(city, townColor("paving", night, s)), `${s} ${when(night)}: city green / paving`).toBeGreaterThanOrEqual(night ? 9 : 12);
        if (!night) expect(deltaE(park, of(landPair("forest", s), night)), `${s}: park / belt`).toBeGreaterThanOrEqual(7);
      }
    }
  });

  it("frosts the crowns of the trees of a city in winter, on the same places", () => {
    const city = sampleCity("S");
    const greens = buildGreens(city);
    const base = scatterTrees(city, greens, 120);
    expect(base.count).toBeGreaterThan(20);
    expect(scatterTrees(city, greens, 120, "woodland")).toEqual(base);
    const winter = scatterTrees(city, greens, 120, "winter");
    expect(winter.count).toBe(base.count);
    expect(winter.place).toEqual(base.place);
    expect(winter.cellStart).toEqual(base.cellStart);
    const crowns = (t: typeof base) => new Set(Array.from({ length: t.count }, (_, k) => [t.look[k * 4], t.look[k * 4 + 1], t.look[k * 4 + 2]].join(",")));
    const frosted = new Set(SCENERY_LOOKS.winter.cityTrees!.map((c) => c.join(",")));
    for (const c of crowns(winter)) expect(frosted.has(c)).toBe(true);
    for (const c of crowns(base)) expect(frosted.has(c)).toBe(false);
    // The variant of each tree (round or pointed) is the same.
    for (let k = 0; k < base.count; k++) expect(winter.look[k * 4 + 3]).toBe(base.look[k * 4 + 3]);
    SCENERY_LOOKS.winter.cityTrees!.forEach((c, k) => {
      const hex = `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
      const was = `#${TREE_COLORS[k]!.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
      expect(chroma(hex)).toBeLessThan(chroma(was));
      expect(c[1]).toBeGreaterThan(Math.max(c[0], c[2]));
    });
  });

  it("paints the green of the 2D map and the mini map in the scenery, and the same dusk under a lens", () => {
    const city = sampleCity("S");
    const frame = minimapFrame(city.bounds, 600, 600);
    const paint = (s: Scenery | undefined, night = false, dusk = false): string[] => {
      const out = new Set<string>();
      const p: MinimapPaint = { dusk, night, colors: null, palette: null, states: null, ...(s ? { scenery: s } : {}) };
      expect(drawGreens(city, p, frame, (_x, _y, _w, _h, color) => void out.add(color))).toBeGreaterThan(0);
      return [...out].sort();
    };
    const rgb = (hex: string) => `rgb(${townRgb(hex).join(",")})`;
    for (const night of TIMES) {
      expect(paint("winter", night)).toContain(rgb(townColor("park", night, "winter")));
      expect(paint("winter", night)).not.toContain(rgb(townColor("park", night, "woodland")));
      expect(paint("woodland", night)).toContain(rgb(townColor("park", night, "woodland")));
      expect(paint("south", night)).toContain(rgb(townColor("park", night, "woodland")));
      expect(paint("winter", night, true)).toEqual(paint("woodland", night, true));
    }
    expect(paint(undefined)).toEqual(paint("woodland"));
    setActiveScenery("winter");
    expect(paint(undefined)).toEqual(paint("winter"));
  });

  it("hands the frosted green to the 3D city in winter only", () => {
    const hex = (v: Vector3) => `#${[v.x, v.y, v.z].map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("")}`;
    const colors = new ThemeColors();
    expect(hex(colors.of("park").value)).toBe(TOWN.park);
    expect(hex(colors.of("cityGreen").value)).toBe(TOWN.cityGreen);
    colors.scenery = "winter";
    expect(hex(colors.of("park").value)).toBe(SCENERY_LOOKS.winter.theme.park!.day);
    expect(hex(colors.of("cityGreen").value)).toBe(SCENERY_LOOKS.winter.theme.cityGreen!.day);
    colors.apply(1);
    expect(hex(colors.of("park").value)).toBe(SCENERY_LOOKS.winter.theme.park!.night);
    colors.scenery = "south";
    expect(hex(colors.of("park").value)).toBe(TOWN_NIGHT.park);
  });
});

describe("a lens over a scenery", () => {
  it("darkens every ground to the same dusk in every scenery, so the colours of a lens stand out as before", () => {
    const kinds = Object.values(Ground);
    for (const night of TIMES) {
      const dusk = (s: Scenery) => ({ night, dusk: true, scenery: s });
      for (const s of SCENERIES) {
        expect(landColor(dusk(s))).toBe(landColor(dusk("woodland")));
        expect(outsideColor(dusk(s))).toBe(outsideColor(dusk("woodland")));
        for (const kind of kinds) {
          // What warns keeps a share of its colour, the same share in every scenery; nothing else keeps any.
          const here = surfaceColor(kind, 0, dusk(s));
          const there = surfaceColor(kind, 0, dusk("woodland"));
          expect(here === null ? null : hexOf(here), `${s} ${when(night)} ground ${kind}`).toBe(there === null ? null : hexOf(there));
        }
      }
    }
  });

  it("is told apart from no lens in every scenery: the land of the dusk is far from the land of the day and the night", () => {
    for (const s of SCENERIES) {
      for (const night of TIMES) {
        const plain = landColor({ night, dusk: false, scenery: s });
        const asking = landColor({ night, dusk: true, scenery: s });
        expect(deltaE(plain, asking), `${s} ${when(night)}`).toBeGreaterThanOrEqual(night ? 8 : 60);
      }
    }
  });
});

describe("the 2D map in a scenery", () => {
  it("paints the land, the water and the grounds in the colours of the scenery", () => {
    expect(flatLight("day")).toEqual({ night: false, dusk: false });
    expect(flatLight("day", "woodland")).toEqual({ night: false, dusk: false });
    expect(flatLight("night", "winter")).toEqual({ night: true, dusk: false, scenery: "winter" });
    for (const s of SCENERIES) {
      for (const night of TIMES) {
        const light = flatLight(night ? "night" : "day", s);
        expect(landColor(light)).toBe(townColor("meadow", night, s));
        expect(outsideColor(light)).toBe(of(themePair("sky", s), night));
        expect(hexOf(surfaceColor(Ground.Forest, 0, light)!)).toBe(of(landPair("forest", s), night));
        expect(hexOf(surfaceColor(Ground.Water, 0, light)!)).toBe(townColor("water", night, s));
        expect(hexOf(surfaceColor(Ground.Rock, 0, light)!)).toBe(of(landPair("rock", s), night));
        expect(hexOf(surfaceColor(Ground.Beach, 0, light)!)).toBe(of(landPair("sand", s), night));
        expect(hexOf(surfaceColor(Ground.Sea, 0, light)!)).toBe(of(landPair("sea", s), night));
        expect(hexOf(surfaceColor(Ground.Meadow, 0, light)!)).toBe(townColor("meadow", night, s));
        // A road is the same road everywhere.
        expect(surfaceColor(Ground.Road, 0, light)).toEqual(surfaceColor(Ground.Road, 0, flatLight(night ? "night" : "day")));
      }
    }
    // A light without a scenery (an older caller) is the default scenery.
    expect(surfaceColor(Ground.Forest, 0, { night: false, dusk: false })).toEqual(surfaceColor(Ground.Forest, 0, flatLight("day", "woodland")));
    expect(hexOf(surfaceColor(Ground.Forest, 0, flatLight("day", "winter"))!)).not.toBe(LAND_COLORS.forest.day);
  });
});

describe("the land scene in a scenery", () => {
  const city = sampleCity("S");

  it("has the same surfaces, ways and mesh in every scenery: only colours differ", () => {
    const base = buildLandScene(city, 240)!;
    expect(base.trees).toBe(SCENERY_LOOKS.woodland.trees);
    expect(base.surfaces.count).toBeGreaterThan(50);
    for (const s of SCENERIES) {
      const scene = buildLandScene(city, 240, s)!;
      expect(scene.surfaces.count).toBe(base.surfaces.count);
      expect(scene.surfaces.rect).toEqual(base.surfaces.rect);
      expect(scene.surfaces.meta).toEqual(base.surfaces.meta);
      expect(scene.surfaces.extra).toEqual(base.surfaces.extra);
      expect(scene.surfaces.ownerA).toEqual(base.surfaces.ownerA);
      expect(scene.ways).toEqual(base.ways);
      expect(scene.mesh.position).toEqual(base.mesh.position);
      expect(scene.mesh.index).toEqual(base.mesh.index);
      expect(scene.fog).toEqual(base.fog);
      expect(scene.targets).toEqual(base.targets);
      expect(scene.trees).toBe(SCENERY_LOOKS[s].trees);
    }
    // Built without a scenery it is the default one, byte for byte.
    expect(buildLandScene(city)!.mesh.color).toEqual(buildLandScene(city, 240, "woodland")!.mesh.color);
    expect(buildLandScene(city, 240, "winter")!.mesh.color).not.toEqual(base.mesh.color);
  });

  it("colours the mountains by the scenery on the same chain", () => {
    const { city: grid } = gridCity();
    const meshOf = (s?: Scenery) => {
      const mesh = new MeshBuild();
      mountainMesh(sampleCity("S"), mesh, s);
      return mesh.finish();
    };
    void grid;
    const base = meshOf();
    expect(base.index.length).toBeGreaterThan(100);
    for (const s of SCENERIES) {
      const m = meshOf(s);
      expect(m.position).toEqual(base.position);
      expect(m.index).toEqual(base.index);
      // Every colour of the mesh is one of the flanks, or lies between the shoulders and the top.
      const [foot, mid, top] = SCENERY_LOOKS[s].flanks;
      for (let v = 0; v < m.color.length; v += 3) {
        for (let k = 0; k < 3; k++) {
          const c = m.color[v + k]!;
          const lo = Math.min(foot[k]!, mid[k]!, top[k]!);
          const hi = Math.max(foot[k]!, mid[k]!, top[k]!);
          expect(c).toBeGreaterThanOrEqual(lo - 1);
          expect(c).toBeLessThanOrEqual(hi + 1);
        }
      }
    }
    // Snow on the tops of the winter chain, none on the grey one; rock below both, so the border reads on white land.
    const most = (m: { color: ArrayLike<number> }) => Math.max(...Array.from(m.color));
    const least = (m: { color: ArrayLike<number> }) => Math.min(...Array.from(m.color));
    expect(most(meshOf("winter"))).toBeGreaterThanOrEqual(240);
    expect(most(base)).toBeLessThanOrEqual(190);
    expect(least(meshOf("winter"))).toBeLessThanOrEqual(150);
  });

  it("plants the trees of the belts on the same lattice: as many, and where the jitter is the same, in the same places", () => {
    const never = () => false;
    const base = scatterForest(city, never, 240);
    expect(base.count).toBeGreaterThan(200);
    const winter = scatterForest(city, never, 240, "winter");
    expect(winter.count).toBe(base.count);
    expect(winter.place).toEqual(base.place);
    expect(winter.look).not.toEqual(base.look);
    // A grove stands in rows: its trees keep nearer to their knots, so a few more or fewer fit along the edges.
    const south = scatterForest(city, never, 240, "south");
    expect(Math.abs(south.count - base.count)).toBeLessThanOrEqual(base.count * 0.06);
    // No tree outside its belt in any scenery.
    const belts = landscapeAreas(city).filter((a) => a.kind === Landscape.Forest);
    for (const s of SCENERIES) {
      const trees = scatterForest(city, never, 240, s);
      for (let k = 0; k < trees.count; k++) {
        const x = trees.place[k * 4]!;
        const z = trees.place[k * 4 + 1]!;
        expect(belts.some((a) => x >= a.x && x <= a.x + a.w && z >= a.z && z <= a.z + a.d), `${s} tree ${k}`).toBe(true);
      }
      // The colours of the crowns are those of the scenery, the slim ones their own where it has them.
      const look = SCENERY_LOOKS[s].trees;
      const allowed = new Set([...look.crowns, ...(look.slimCrowns ?? [])].map((c) => c.join(",")));
      for (let k = 0; k < trees.count; k++) expect(allowed.has([trees.look[k * 4], trees.look[k * 4 + 1], trees.look[k * 4 + 2]].join(","))).toBe(true);
    }
  });

  it("draws a tree of a belt with the same number of triangles in every scenery, low enough not to hide a building", () => {
    const base = forestTreeModel(SCENERY_LOOKS.woodland.trees);
    expect(base.index.length / 3).toBe(14);
    for (const s of SCENERIES) {
      const trees = SCENERY_LOOKS[s].trees;
      const model = forestTreeModel(trees);
      expect(model.index).toEqual(base.index);
      expect(model.position.length).toBe(base.position.length);
      // The tallest shape at the largest size a tree of a belt takes (0.78): under four metres.
      expect(Math.max(trees.wide[2], trees.slim[2]) * 0.78, s).toBeLessThan(4);
      expect(trees.slimShare).toBeGreaterThan(0);
      expect(trees.slimShare).toBeLessThan(1);
    }
    // The default tree is the tree as it was: crown from 1.2 m, widest at 1.75 m, top at 3.9 m; pointed 0.4 m higher.
    const y = (m: typeof base, v: number) => m.position[v * 3 + 1]!;
    expect([y(base, 6), y(base, 7), y(base, 11)]).toEqual([1.2, 1.75, 3.9]);
    expect(base.shape[11 * 3 + 1]).toBeCloseTo(0.4);
  });
});

describe("the colours of the 3D city in a scenery", () => {
  it("hand out the open land, the water and the grounds of the scenery, and the rest as before", () => {
    const hex = (v: Vector3) => `#${[v.x, v.y, v.z].map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("")}`;
    const colors = new ThemeColors();
    expect(hex(colors.of("meadow").value)).toBe(TOWN.meadow);
    expect(hex(colors.land("forest").value)).toBe(LAND_COLORS.forest.day);
    const street = colors.of("street");
    colors.scenery = "winter";
    expect(hex(colors.of("meadow").value)).toBe(SCENERY_LOOKS.winter.theme.meadow!.day);
    expect(hex(colors.of("water").value)).toBe(SCENERY_LOOKS.winter.theme.water!.day);
    expect(hex(colors.land("forest").value)).toBe(SCENERY_LOOKS.winter.land.forest!.day);
    expect(hex(colors.land("road").value)).toBe(LAND_COLORS.road.day);
    expect(hex(colors.sheen().value)).toBe(SCENERY_LOOKS.winter.sheen.day);
    // A colour no scenery replaces is the same uniform as before.
    expect(colors.of("street")).toBe(street);
    colors.apply(1);
    expect(hex(colors.of("meadow").value)).toBe(SCENERY_LOOKS.winter.theme.meadow!.night);
  });
});

describe("the mini map in a scenery", () => {
  it("paints its land, forest and water in the colours of the scenery, and the same dusk under a lens", () => {
    const city = sampleCity("S");
    const frame = minimapFrame(city.bounds, 400, 400);
    const paint = (s: Scenery | undefined, night = false, dusk = false): string[] => {
      const out = new Set<string>();
      const p: MinimapPaint = { dusk, night, colors: null, palette: null, states: null, ...(s ? { scenery: s } : {}) };
      expect(drawLandscape(city, p, frame, (_x, _y, _w, _h, color) => void out.add(color))).toBeGreaterThan(0);
      return [...out].sort();
    };
    const rgb = (hex: string) => `rgb(${townRgb(hex).join(",")})`;
    for (const night of TIMES) {
      for (const s of SCENERIES) {
        expect(minimapBackground(false, night, s)).toBe(rgb(townColor("meadow", night, s)));
        expect(paint(s, night)).toContain(rgb(townColor("water", night, s)));
      }
      expect(paint("winter", night)).not.toEqual(paint("woodland", night));
      expect(paint("south", night)).not.toEqual(paint("winter", night));
      // Under a lens the map is as dark in every scenery.
      expect(paint("winter", night, true)).toEqual(paint("woodland", night, true));
      expect(minimapBackground(true, night, "winter")).toBe(minimapBackground(true, night, "woodland"));
    }
    // Without a scenery in the paint the one of the window applies.
    expect(paint(undefined)).toEqual(paint("woodland"));
    setActiveScenery("south");
    expect(paint(undefined)).toEqual(paint("south"));
    expect(minimapBackground(false)).toBe(rgb(SCENERY_LOOKS.south.theme.meadow!.day));
  });
});

describe("the words of the landscape in the window", () => {
  const KINDS = [Landscape.Forest, Landscape.Water, Landscape.Mountains, Landscape.Coast];
  const meaning = (legend: string) => legend.slice(legend.indexOf(": ") + 2);

  it("has German names for every scenery and every border, with the meaning of the default scenery", () => {
    for (const s of SCENERIES) {
      expect(SCENERY_TEXT_DE[s].name.length).toBeGreaterThan(0);
      expect(SCENERY_TEXT_DE[s].line.length).toBeGreaterThan(0);
      const text = landscapeTextDe(s);
      for (const k of KINDS) {
        expect(BORDER_WORDS_DE[s][k].length, `${s} ${k}`).toBeGreaterThan(0);
        expect(text[k].word).toBe(BORDER_WORDS_DE[s][k]);
        expect(meaning(text[k].legend), `${s} ${k}`).toBe(meaning(LANDSCAPE_TEXT_DE[k].legend));
      }
      expect(new Set(KINDS.map((k) => text[k].word)).size, s).toBe(KINDS.length);
      expect(meaning(crossingTextDe(s)[Crossing.Road].legend)).toBe(meaning(CROSSING_TEXT_DE[Crossing.Road].legend));
    }
    expect(landscapeTextDe("woodland")).toBe(LANDSCAPE_TEXT_DE);
    expect(crossingTextDe("winter")[Crossing.Road].legend).toBe("Straße durch den Nadelwald: eine Abhängigkeit zwischen zwei Projekten");
    expect(crossingTextDe("south")[Crossing.Road].legend).toBe("Straße durch den Olivenhain: eine Abhängigkeit zwischen zwei Projekten");
    expect(crossingTextDe("south")[Crossing.Bridge]).toBe(CROSSING_TEXT_DE[Crossing.Bridge]);
  });

  it("follows the scenery of the window and its language", () => {
    expect(LANDSCAPE_TEXT_L[Landscape.Forest]).toEqual(LANDSCAPE_TEXT[Landscape.Forest]);
    setActiveScenery("winter");
    expect(LANDSCAPE_TEXT_L[Landscape.Forest].word).toBe("pine forest");
    expect(LANDSCAPE_TEXT_L[Landscape.Water].legend).toBe("icy water: the border of a solution folder");
    expect(CROSSING_TEXT_L[Crossing.Road].legend).toBe("road through the pine forest: a dependency between two projects");
    expect(Object.keys(LANDSCAPE_TEXT_L).length).toBe(4);
    setLocale("de");
    expect(LANDSCAPE_TEXT_L[Landscape.Forest].word).toBe("Nadelwald");
    expect(LANDSCAPE_TEXT_L[Landscape.Mountains].legend).toBe("Schneeberge: die Grenze der Solution; dahinter liegt das Ausland");
    expect(sceneryName("winter")).toBe("Winter");
    expect(sceneryName("woodland")).toBe("Wald und Wiese");
    expect(sceneryLine("south")).toBe(SCENERY_TEXT_DE.south.line);
    setActiveScenery("south");
    expect(LANDSCAPE_TEXT_L[Landscape.Forest].word).toBe("Olivenhain");
    setLocale("en");
    expect(LANDSCAPE_TEXT_L[Landscape.Coast].word).toBe("rocky coast");
    expect(sceneryName("south")).toBe("South");
  });

  it("names the borders in the key by the names of the scenery and in its colours, and the scenery itself last", () => {
    const city = sampleCity("S");
    const plain = landKey(city)[0]!;
    expect(plain.title).toBe("Landscape");
    expect(plain.entries[0]).toMatchObject({ word: "forest", color: LAND_COLORS.forest.day });
    expect(plain.entries.at(-1)!.word).toBe("Woodland");
    expect(plain.entries.at(-1)!.meaning).toContain("Every landscape means the same");
    expect(plain.entries.at(-1)!.meaning).toContain("green meadows");
    setActiveScenery("winter");
    const winter = landKey(city)[0]!;
    expect(winter.entries.map((e) => e.word).slice(0, 4)).toEqual(["pine forest", "icy water", "snow mountains", "icy coast"]);
    expect(winter.entries.slice(0, 4).map((e) => e.meaning)).toEqual(plain.entries.slice(0, 4).map((e) => e.meaning));
    expect(winter.entries.at(-1)!.word).toBe("Winter");
    expect(winter.entries.length).toBe(plain.entries.length);
    expect(winter.entries[0]!.color).toBe(SCENERY_LOOKS.winter.land.forest!.day);
    expect(landKey(city, true)[0]!.entries[0]!.color).toBe(SCENERY_LOOKS.winter.land.forest!.night);
    expect(keyColor("road")).toBe(LAND_COLORS.road.day);
    expect(landLegend(city)[0]).toMatchObject({ text: "pine forest: separate projects", color: SCENERY_LOOKS.winter.land.forest!.day });
    setLocale("de");
    expect(landKey(city)[0]!.entries.map((e) => e.word).slice(0, 2)).toEqual(["Nadelwald", "eisiges Wasser"]);
    expect(landKey(city)[0]!.entries.at(-1)!.word).toBe("Winter");
    expect(landKey(city)[1]!.entries[0]!.word).toBe("Straße durch den Nadelwald");
  });

  it("shows three samples of a scenery: open land, the belt, water", () => {
    expect(scenerySamples("woodland", false)).toEqual([TOWN.meadow, LAND_COLORS.forest.day, TOWN.water]);
    expect(scenerySamples("winter", true)).toEqual([SCENERY_LOOKS.winter.theme.meadow!.night, SCENERY_LOOKS.winter.land.forest!.night, SCENERY_LOOKS.winter.theme.water!.night]);
  });
});

/** A renderer that only records what it is told. */
function recorder(): CountingRenderer & { calls: [string, unknown][] } {
  const calls: [string, unknown][] = [];
  const target: Record<string, unknown> = { frameCount: 0, calls };
  return new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop as string];
      if (typeof prop !== "string" || prop === "then") return undefined;
      return (...args: unknown[]) => {
        calls.push([prop, args[0]]);
        if (prop === "stats") return { gpu: "ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)" };
        if (prop === "onCameraChange" || prop === "onDetailChange") return () => {};
        if (prop === "groundView") return null;
        return undefined;
      };
    },
  }) as unknown as CountingRenderer & { calls: [string, unknown][] };
}

describe("the renderer that switches to the map", () => {
  it("passes the scenery on, and hands it to the map before the city when it switches", () => {
    const three = recorder();
    const flat = recorder();
    const r = new SwitchingRenderer({ setting: "auto", create3d: () => three, create2d: () => flat });
    r.mount(new EventTarget() as unknown as HTMLCanvasElement);
    r.setScenery("winter");
    expect(three.calls.filter(([name]) => name === "setScenery")).toEqual([["setScenery", "winter"]]);
    r.load(sampleCity("S"));
    r.showFlat("context-lost");
    const names = flat.calls.map(([name]) => name);
    expect(flat.calls.find(([name]) => name === "setScenery")).toEqual(["setScenery", "winter"]);
    expect(names.indexOf("setScenery")).toBeLessThan(names.indexOf("load"));
    r.setScenery("south");
    expect(flat.calls.at(-1)).toEqual(["setScenery", "south"]);
  });

  it("tells a map that starts without a scenery nothing: it shows the default", () => {
    const flat = recorder();
    const r = new SwitchingRenderer({ setting: "2d", create3d: () => recorder(), create2d: () => flat });
    r.mount(new EventTarget() as unknown as HTMLCanvasElement);
    r.load(sampleCity("S"));
    expect(flat.calls.some(([name]) => name === "setScenery")).toBe(false);
  });
});
