import { describe, expect, it } from "vitest";
import { BuildingForm, Flag, NodeKind, type CityPackage } from "@codecivitas/core";
import { buildGreens, DecorKind } from "../src/render/greens.js";
import {
  assignParkStyles,
  CITY_PARK_LONG,
  CITY_PARK_SHORT,
  districtFamily,
  familiesOf,
  familyOf,
  FAMILY_MAP_COLORS,
  FAMILY_STYLES,
  ParkFamily,
  parkMapColor,
  ParkStyle,
  PARK_STYLES,
  styleFits,
  type ParkInput,
} from "../src/render/park-kinds.js";
import { townColor, townRgb } from "../src/render/town-colors.js";
import { groundPicture } from "../src/render/flat/flat-scene.js";
import { scatterTrees } from "../src/render/scatter.js";
import { cityKey, parkKey } from "../src/ui/panels.js";
import { gridCity, sampleCity } from "./helpers.js";

/** The grid city with a form for every building: the first `n` of each district get `form`, the rest are offices. */
function withForms(forms: Record<number, number[]>): ReturnType<typeof gridCity> {
  const grid = gridCity();
  grid.city.form = new Uint8Array(grid.city.nodeCount);
  grid.buildings.forEach((list, d) => (forms[d] ?? []).forEach((form, k) => (grid.city.form![list[k]!] = form)));
  return grid;
}

const F = BuildingForm;

describe("the family of a district", () => {
  it("counts from 30 % of its direct buildings and at least four", () => {
    // Three houses of nine: 33 %. Two of nine: 22 %.
    const { city, districts } = withForms({ 0: [F.House, F.House, F.House], 1: [F.House, F.House] });
    expect(districtFamily(city, districts[0]!)).toBe(ParkFamily.Playground);
    expect(districtFamily(city, districts[1]!)).toBe(ParkFamily.Neutral);
  });

  it("reads town halls with customs gates, factories with warehouses and power plants, and sheds", () => {
    const { city, districts } = withForms({
      0: [F.Hall, F.Customs, F.Hall, F.Customs],
      1: [F.Factory, F.Warehouse, F.House],
      2: [F.Shed, F.Shed, F.Shed, F.Shed, F.Shed],
      3: [F.Office, F.Office, F.Office, F.Office, F.Office, F.Office, F.Kiosk, F.Frame, F.Shop],
    });
    expect(districtFamily(city, districts[0]!)).toBe(ParkFamily.Garden);
    expect(districtFamily(city, districts[1]!)).toBe(ParkFamily.Neutral); // two of nine
    expect(districtFamily(city, districts[2]!)).toBe(ParkFamily.Allotments);
    expect(districtFamily(city, districts[3]!)).toBe(ParkFamily.Neutral); // offices make no family
    city.form![city.subtreeEnd[districts[1]!]! - 1] = F.Factory;
    expect(districtFamily(city, districts[1]!)).toBe(ParkFamily.Works);
  });

  it("puts the test project first, then the square of tall buildings, then the prevailing kind", () => {
    const { city, districts, cities } = withForms({ 0: [F.House, F.House, F.House, F.House, F.House] });
    expect(districtFamily(city, districts[0]!, true)).toBe(ParkFamily.Fountain);
    city.flags[cities[0]!] = Flag.Test;
    expect(districtFamily(city, districts[0]!)).toBe(ParkFamily.Schoolyard);
    expect(districtFamily(city, districts[0]!, true)).toBe(ParkFamily.Schoolyard);
  });

  it("needs four buildings for any family", () => {
    const { city, districts, buildings } = withForms({ 0: [F.House, F.House, F.House] });
    // Leave three buildings: the other six are counted out (they stand for sub-districts here).
    for (const b of buildings[0]!.slice(3)) city.kind[b] = NodeKind.District;
    expect(districtFamily(city, districts[0]!)).toBe(ParkFamily.Neutral);
  });
});

/** Parks given by hand: one rectangle per entry [owner, x, z, w, d], all parks. */
function input(parks: [number, number, number, number, number][], square: number[] = []): ParkInput {
  return {
    count: parks.length,
    rect: parks.flatMap((p) => p.slice(1)),
    owner: parks.map((p) => p[0]),
    park: parks.map(() => 1),
    meadow: parks.map(() => 0),
    square: parks.map((_, i) => (square.includes(i) ? 1 : 0)),
  };
}

describe("the style of a park", () => {
  it("fits its minimum size, else a smaller style of the family, at last a meadow with a single tree", () => {
    const { city, districts } = withForms({ 0: [F.House, F.House, F.House, F.House, F.House], 1: [F.House, F.House, F.House, F.House, F.House] });
    const d = districts[0]!;
    const styles = assignParkStyles(city, input([[d, 0, 0, 14, 11], [d, 0, 0, 10, 7], [d, 0, 0, 30, 5]]));
    expect(familyOf(styles[0]!)).toBe(ParkFamily.Playground);
    // 10 × 7 takes the small playground B only.
    expect(styles[1]).toBe(ParkStyle.PlaygroundB);
    expect(styles[2]).toBe(ParkStyle.SingleTree);
    for (let r = 0; r < 2; r++) expect(styleFits(styles[r] as ParkStyle, r === 0 ? 14 : 10, r === 0 ? 11 : 7)).toBe(true);
  });

  it("never repeats a style in one district, nor across a street to a neighbour, where another one fits", () => {
    const forms = Array.from({ length: 9 }, () => F.House);
    const { city, districts } = withForms({ 0: forms, 1: forms, 2: forms, 3: forms });
    const [d0, d1, d2, d3] = districts as [number, number, number, number];
    // Districts 0 and 1 lie 4 m apart, as do 2 and 3; the two cities are far apart.
    const styles = assignParkStyles(city, input([[d0, 0, 0, 14, 12], [d0, 0, 0, 14, 12], [d1, 0, 0, 14, 12], [d2, 0, 0, 14, 12], [d3, 0, 0, 14, 12]]));
    expect(styles[0]).not.toBe(styles[1]);
    expect(styles[2]).not.toBe(styles[0]);
    expect(styles[2]).not.toBe(styles[1]);
    expect(styles[3]).not.toBe(styles[4]);
    for (const s of styles) expect(familyOf(s)).toBe(ParkFamily.Playground);
  });

  it("keeps a conflict that cannot be avoided where it is", () => {
    const forms = Array.from({ length: 9 }, () => F.Factory);
    const { city, districts } = withForms({ 0: forms, 1: forms });
    // Works has two styles; three parks next to each other must repeat one, the rest stays as chosen.
    const styles = assignParkStyles(city, input([[districts[0]!, 0, 0, 12, 8], [districts[0]!, 0, 0, 12, 8], [districts[1]!, 0, 0, 12, 8]]));
    expect(styles[0]).not.toBe(styles[1]);
    expect(FAMILY_STYLES[ParkFamily.Works]).toContain(styles[2]);
  });

  it("makes the square of a district of tall buildings a fountain square", () => {
    const { city, districts } = withForms({ 0: [F.House, F.House, F.House, F.House, F.House] });
    const d = lotOfDistrict(city, districts[0]!);
    // The free strip east of the buildings holds the square (`CityPackage.plazas`).
    city.plazas = new Float32Array([d.x + 31, d.z + 10, 5, 5]);
    const g = buildGreens(city);
    const square = Array.from({ length: g.count }, (_, r) => r).find((r) => g.kind[r] === DecorKind.Park && g.owner[r] === districts[0])!;
    expect(familyOf(g.style[square]!)).toBe(ParkFamily.Fountain);
    const others = Array.from({ length: g.count }, (_, r) => r).filter((r) => r !== square && g.kind[r] === DecorKind.Park && g.owner[r] === districts[0]);
    for (const r of others) expect(familyOf(g.style[r]!)).not.toBe(ParkFamily.Fountain);
  });

  it("gives each city at most one city park: its largest green from 24 × 18 m", () => {
    const { city, districts } = withForms({});
    const styles = assignParkStyles(city, input([[districts[0]!, 0, 0, 30, 20], [districts[1]!, 0, 0, 40, 20], [districts[2]!, 0, 0, 23, 30], [districts[3]!, 0, 0, 20, 17]]));
    expect(styles[1]).toBe(ParkStyle.CityPark);
    expect(styles[0]).not.toBe(ParkStyle.CityPark);
    // The second city: 23 × 30 is large enough either way round, 20 × 17 is not.
    expect(styles[2]).toBe(ParkStyle.CityPark);
    expect(styles[3]).not.toBe(ParkStyle.CityPark);
    expect(styleFits(ParkStyle.CityPark, CITY_PARK_SHORT, CITY_PARK_LONG)).toBe(true);
  });

  it("is fixed by the package alone, never by a clock or chance", () => {
    const one = buildGreens(sampleCity("S"));
    const two = buildGreens(sampleCity("S"));
    expect([...one.style]).toEqual([...two.style]);
    // Every park has a style, nothing else has one but the meadow that is a city park.
    for (let r = 0; r < one.count; r++) {
      if (one.kind[r] === DecorKind.Park) expect(one.style[r]).toBeGreaterThan(0);
      else if (one.style[r]) expect(one.style[r]).toBe(ParkStyle.CityPark);
    }
  });

  it("fits every park of a generated city, with at most one city park per city", () => {
    const city = sampleCity("S");
    const g = buildGreens(city);
    const cityParks = new Map<number, number>();
    for (let r = 0; r < g.count; r++) {
      const s = g.style[r]!;
      if (!s) continue;
      expect(styleFits(s as ParkStyle, g.rect[r * 4 + 2]!, g.rect[r * 4 + 3]!)).toBe(true);
      if (s === ParkStyle.CityPark) {
        let c = g.owner[r]!;
        while (city.kind[c] !== NodeKind.City) c = city.parent[c]!;
        cityParks.set(c, (cityParks.get(c) ?? 0) + 1);
      }
    }
    expect(cityParks.size).toBeGreaterThan(0);
    for (const n of cityParks.values()) expect(n).toBe(1);
    // A test project's parks are schoolyards (or a city park, or too small for one).
    for (let r = 0; r < g.count; r++) {
      if (g.kind[r] !== DecorKind.Park || !(city.flags[g.owner[r]!]! & Flag.Test)) continue;
      expect([ParkFamily.Schoolyard, ParkFamily.CityPark, ParkFamily.Neutral]).toContain(familyOf(g.style[r]!));
    }
  });

  it("has about six families with a meaning and a table that covers every style", () => {
    const meaningful = new Set(PARK_STYLES.map((s) => s.family).filter((f) => f !== ParkFamily.Neutral && f !== ParkFamily.CityPark));
    expect(meaningful.size).toBeLessThanOrEqual(6);
    for (const [family, styles] of Object.entries(FAMILY_STYLES)) for (const s of styles) expect(PARK_STYLES[s]!.family).toBe(Number(family));
  });
});

describe("the key to the parks", () => {
  it("names every family the city has, a park without a meaning as such", () => {
    const city = sampleCity("S");
    const g = buildGreens(city);
    const families = familiesOf(g.style);
    const key = parkKey(city);
    expect(key.length).toBe(families.length);
    expect(key.some((e) => e.word === "park (no meaning)")).toBe(families.includes(ParkFamily.Neutral));
    if (families.includes(ParkFamily.Schoolyard)) expect(key.find((e) => e.word === "schoolyard")?.meaning).toBe("district of a test project");
    for (const e of key) expect(e.color).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

describe("trees of the kinds of parks", () => {
  it("stay about as many as before the kinds", () => {
    const city = sampleCity("S");
    const g = buildGreens(city);
    const now = scatterTrees(city, g, 120).count;
    const before = scatterTrees(city, { ...g, style: new Uint8Array(g.count) }, 120).count;
    expect(now).toBeGreaterThan(before * 0.7);
    expect(now).toBeLessThan(before * 1.3);
  });
});

function lotOfDistrict(city: CityPackage, i: number) {
  return { x: city.lot[i * 4]!, z: city.lot[i * 4 + 1]!, w: city.lot[i * 4 + 2]!, d: city.lot[i * 4 + 3]! };
}

/** CIE76 distance of two "#rrggbb" colours. */
function deltaE(a: string, b: string): number {
  const lab = (hex: string) => {
    const lin = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const [r, g, b] = townRgb(hex).map(lin) as [number, number, number];
    const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
    const y = r * 0.2126 + g * 0.7152 + b * 0.0722;
    const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
    const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
  };
  const p = lab(a);
  const q = lab(b);
  return Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!);
}

describe("the kinds of parks on a map from above", () => {
  const families = Object.values(ParkFamily) as ParkFamily[];

  it("keeps the green for the city park and the parks without a meaning", () => {
    for (const night of [false, true]) {
      expect(parkMapColor(ParkFamily.Neutral, night)).toBe(townColor("park", night));
      expect(parkMapColor(ParkFamily.CityPark, night)).toBe(townColor("park", night));
    }
  });

  it("tells the families apart by day and at night, and each from the green", () => {
    for (const night of [false, true]) {
      const tones = families.filter((f) => f !== ParkFamily.CityPark).map((f) => [f, parkMapColor(f, night)] as const);
      for (const [, c] of tones) expect(c).toMatch(/^#[0-9a-f]{6}$/);
      for (let i = 0; i < tones.length; i++) {
        for (let j = i + 1; j < tones.length; j++) expect(deltaE(tones[i]![1], tones[j]![1]), `${tones[i]![0]} / ${tones[j]![0]}`).toBeGreaterThanOrEqual(night ? 7 : 11);
      }
    }
  });

  it("stays quiet: near the green, never a loud colour", () => {
    for (const f of families) {
      const tone = FAMILY_MAP_COLORS[f];
      if (!tone) continue;
      for (const night of [false, true]) {
        const [r, g, b] = townRgb(night ? tone.night : tone.day);
        // Chroma as max - min of the channels: the projects' colours reach well over 100.
        expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(70);
        expect(deltaE(night ? tone.night : tone.day, townColor("park", night))).toBeLessThan(night ? 40 : 45);
      }
    }
  });

  it("names the kinds in the key of the 2D map with the tones the map draws", () => {
    const city = sampleCity("S");
    for (const night of [false, true]) {
      const flat = parkKey(city, night, true);
      const families = familiesOf(buildGreens(city).style);
      expect(flat.length).toBe(families.length);
      families.forEach((f, k) => {
        if (f !== ParkFamily.CityPark) expect(flat[k]!.color).toBe(parkMapColor(f, night));
      });
      const ground = cityKey(city, night, false, false, true).find((s) => s.title === "Ground")!.entries.map((e) => e.word);
      expect(ground).toContain("park (no meaning)");
      for (const e of flat) expect(ground).toContain(e.word);
    }
  });

  it("paints the tones on the ground of the 2D map", () => {
    const city = sampleCity("S");
    const pic = groundPicture({ city, land: null, colors: null, palette: null, states: null, light: { night: false, dusk: false }, scale: 0.25 });
    const colours = new Set(pic.groups.map((g) => g.color));
    const shown = familiesOf(buildGreens(city).style).filter((f) => f !== ParkFamily.Neutral && f !== ParkFamily.CityPark);
    expect(shown.length).toBeGreaterThan(0);
    for (const f of shown) expect(colours.has(`rgb(${townRgb(parkMapColor(f)).join(",")})`)).toBe(true);
  });
});
