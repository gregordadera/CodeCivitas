/**
 * Kinds of parks: every park on free building land gets a **family** from its district and a **style** (the
 * variant of the family) from the ID of the district. The family says something quiet about the district, so a park
 * helps to find one's way: a playground lies among houses (data types), a schoolyard in a test project, allotments
 * among sheds (tools), a formal garden among town halls and customs gates, a green with poplars among factories,
 * warehouses and power plants, a fountain square in the free middle of a district of tall buildings. Each city has at
 * most one city park with a small round pond: its largest green. Anything else is a park without a meaning (rose
 * garden, kickabout), and land too narrow for its kind is a meadow with a single tree.
 *
 * Pure logic on the city package: no GPU, no DOM, no clock, no Git. The same city always gets the same parks; a
 * family changes only when its district really changes, a style is fixed by the ID of the district.
 *
 * Rules:
 * - A family counts from 30 % of the direct buildings of the district and at least four buildings. The test project
 *   comes first, then the square of a district of tall buildings, then the kind that prevails. Otherwise neutral.
 * - Every style has a minimum size. If it does not fit, a smaller style of the family is taken, at last the meadow
 *   with a single tree.
 * - Neighbouring districts (across a street, up to 12 m) and parks of the same district never get the same style
 *   where the family has another one that fits. Chosen in a fixed order (the order of the parks); a conflict that
 *   cannot be avoided stays where it is.
 */

import { BuildingForm, Flag, NodeKind, type CityPackage, type Scenery } from "@codecivitas/core";
import { formOf } from "./building-shape.js";
import { townColor } from "./town-colors.js";

/** What a park says about its district. The numbers are the order of the legend and never change. */
export const ParkFamily = {
  Playground: 0,
  Schoolyard: 1,
  Allotments: 2,
  Garden: 3,
  Fountain: 4,
  Works: 5,
  CityPark: 6,
  Neutral: 7,
} as const;
export type ParkFamily = (typeof ParkFamily)[keyof typeof ParkFamily];

/**
 * The style of a park: what the ground and the furniture look like. 0 is a park without a style (the plain park of
 * old: hedge, cross of paths), for what is not a park of a district. The numbers go to the GPU and never change.
 */
export const ParkStyle = {
  Plain: 0,
  /** Sand, swing and slide. */
  PlaygroundA: 1,
  /** Sand, climbing frame and seesaw. */
  PlaygroundB: 2,
  /** Sand, climbing tower and roundabout. */
  PlaygroundC: 3,
  /** Court with lines and two hoops. */
  SchoolyardA: 4,
  /** Half court with one hoop, two table tennis tables. */
  SchoolyardB: 5,
  /** Two rows of plots with beds and huts, a path between them. */
  AllotmentsA: 6,
  /** One row of narrow plots along a path. */
  AllotmentsB: 7,
  /** Gravel cross and ring, hedged beds, fountain in the middle. */
  GardenA: 8,
  /** Gravel path round the border, clipped hedge blocks, fountain. */
  GardenB: 9,
  /** Paving, fountain in the middle, benches round it, trees in planters at the corners. */
  FountainA: 10,
  /** Paving, fountain at one end, rows of trees in planters. */
  FountainB: 11,
  /** Rough meadow, a row of poplars along one long side, a gravel track along the other. */
  WorksA: 12,
  /** Rough meadow, rows of poplars at both ends, a gravel track through the middle. */
  WorksB: 13,
  /** Winding paths, small round pond, groups of trees, pavilion. */
  CityPark: 14,
  /** Rose beds, gravel cross, rose arches. */
  RoseGarden: 15,
  /** Mown lawn with two small goals. */
  Kickabout: 16,
  /** Tall grass, one large tree, a bench. */
  SingleTree: 17,
} as const;
export type ParkStyle = (typeof ParkStyle)[keyof typeof ParkStyle];

export interface ParkStyleInfo {
  style: ParkStyle;
  family: ParkFamily;
  /** Shortest side and longest side in metres it needs at least. */
  minShort: number;
  minLong: number;
}

const S = ParkStyle;
const F = ParkFamily;

export const PARK_STYLES: readonly ParkStyleInfo[] = [
  { style: S.Plain, family: F.Neutral, minShort: 0, minLong: 0 },
  { style: S.PlaygroundA, family: F.Playground, minShort: 8, minLong: 11 },
  { style: S.PlaygroundB, family: F.Playground, minShort: 7, minLong: 10 },
  { style: S.PlaygroundC, family: F.Playground, minShort: 10, minLong: 13 },
  { style: S.SchoolyardA, family: F.Schoolyard, minShort: 10, minLong: 16 },
  { style: S.SchoolyardB, family: F.Schoolyard, minShort: 8, minLong: 11 },
  { style: S.AllotmentsA, family: F.Allotments, minShort: 9, minLong: 12 },
  { style: S.AllotmentsB, family: F.Allotments, minShort: 6, minLong: 8 },
  { style: S.GardenA, family: F.Garden, minShort: 10, minLong: 12 },
  { style: S.GardenB, family: F.Garden, minShort: 8, minLong: 10 },
  { style: S.FountainA, family: F.Fountain, minShort: 8, minLong: 9 },
  { style: S.FountainB, family: F.Fountain, minShort: 5, minLong: 6 },
  { style: S.WorksA, family: F.Works, minShort: 6, minLong: 8 },
  { style: S.WorksB, family: F.Works, minShort: 6, minLong: 10 },
  { style: S.CityPark, family: F.CityPark, minShort: 18, minLong: 24 },
  { style: S.RoseGarden, family: F.Neutral, minShort: 7, minLong: 8 },
  { style: S.Kickabout, family: F.Neutral, minShort: 9, minLong: 13 },
  { style: S.SingleTree, family: F.Neutral, minShort: 0, minLong: 0 },
];

/** The styles of a family, in the order a preference counts them. */
export const FAMILY_STYLES: Readonly<Record<ParkFamily, readonly ParkStyle[]>> = {
  [F.Playground]: [S.PlaygroundA, S.PlaygroundB, S.PlaygroundC],
  [F.Schoolyard]: [S.SchoolyardA, S.SchoolyardB],
  [F.Allotments]: [S.AllotmentsA, S.AllotmentsB],
  [F.Garden]: [S.GardenA, S.GardenB],
  [F.Fountain]: [S.FountainA, S.FountainB],
  [F.Works]: [S.WorksA, S.WorksB],
  [F.CityPark]: [S.CityPark],
  [F.Neutral]: [S.RoseGarden, S.Kickabout],
};

/**
 * Colours of the grounds of the kinds of parks, by day and at night (dark, but each keeps its hue). The
 * water of the pond is the water of the town (`TOWN.water`, `TOWN_NIGHT.water`).
 */
export const PARK_COLORS = {
  sand: { day: "#e6d7a8", night: "#45412f" },
  court: { day: "#c98b6b", night: "#4f362b" },
  line: { day: "#f6f3ec", night: "#8e959e" },
  soil: { day: "#94765a", night: "#33291f" },
  rose: { day: "#d9668a", night: "#64323f" },
  dry: { day: "#d3d59c", night: "#2f3626" },
  paving: { day: "#dfdad0", night: "#43423d" },
  hedge: { day: "#82a873", night: "#192a1f" },
  water: { day: "#9fc6e0", night: "#1e4262" },
} as const;

/** The colour that stands for a family in the city key: what its ground shows most. */
export const FAMILY_SWATCH: Readonly<Record<ParkFamily, keyof typeof PARK_COLORS | "park">> = {
  [F.Playground]: "sand",
  [F.Schoolyard]: "court",
  [F.Allotments]: "soil",
  [F.Garden]: "hedge",
  [F.Fountain]: "paving",
  [F.Works]: "dry",
  [F.CityPark]: "water",
  [F.Neutral]: "park",
};

/**
 * How a family shows on a map from above (the 2D map and the mini map): a quiet tone of the
 * green, turned towards the ground its parks show most (`FAMILY_SWATCH`): sand for a playground, the court for a
 * schoolyard, the beds for allotments, the paving for a fountain square, the dry meadow for a green with poplars, a
 * fuller green for a formal garden. The shares were chosen so that every two families lie at least about 11 apart
 * (CIE76) by day and 7 at night, and the tones stay near the green and quiet next to the colours of the projects. The
 * night lies closer together and has larger shares; the garden there is a fuller green rather than a darker one,
 * which read as a hole on the dark plates. The city park and the parks without a meaning keep the green of the park
 * (`TOWN.park`); the city park shows its pond instead.
 */
export const FAMILY_MAP_COLORS: Readonly<Record<ParkFamily, { day: string; night: string } | null>> = {
  [F.Playground]: { day: "#d5d7a5", night: "#4b4a36" },
  [F.Schoolyard]: { day: "#c1a980", night: "#523c2f" },
  [F.Allotments]: { day: "#9a9973", night: "#302b21" },
  [F.Garden]: { day: "#789b6a", night: "#265232" },
  [F.Fountain]: { day: "#d2d9c2", night: "#474a43" },
  [F.Works]: { day: "#acb982", night: "#364428" },
  [F.CityPark]: null,
  [F.Neutral]: null,
};

/**
 * "#rrggbb" of a family on a map from above, by day or at night (`FAMILY_MAP_COLORS`). The tone of a family is the
 * same in every scenery; the plain green follows the scenery (frosted in winter).
 */
export function parkMapColor(family: ParkFamily, night = false, scenery?: Scenery): string {
  const tone = FAMILY_MAP_COLORS[family];
  return tone ? tone[night ? "night" : "day"] : townColor("park", night, scenery);
}

export function familyOf(style: number): ParkFamily {
  return PARK_STYLES[style]?.family ?? F.Neutral;
}

/** The families of the parks that have a style (`Greens.style`), in the order of the legend. */
export function familiesOf(styles: ArrayLike<number>): ParkFamily[] {
  const seen = new Set<ParkFamily>();
  for (let r = 0; r < styles.length; r++) if (styles[r]) seen.add(familyOf(styles[r]!));
  return [...seen].sort((a, b) => a - b);
}

/** True if a style fits on a rectangle of w × d metres. */
export function styleFits(style: ParkStyle, w: number, d: number): boolean {
  const info = PARK_STYLES[style]!;
  return Math.min(w, d) >= info.minShort - 1e-6 && Math.max(w, d) >= info.minLong - 1e-6;
}

/** A family counts from this share of the direct buildings of a district … */
export const FAMILY_SHARE = 0.3;
/** … and from this many buildings. */
export const FAMILY_MIN_BUILDINGS = 4;
/** Two districts are neighbours if the street between them is at most this wide. */
export const NEIGHBOUR_GAP = 12;
/** The city park needs a green of at least this size (either way round). */
export const CITY_PARK_SHORT = 18;
export const CITY_PARK_LONG = 24;

/** The building forms that make a family, in the order a tie is decided. */
const FAMILY_FORMS: readonly [ParkFamily, readonly number[]][] = [
  [F.Playground, [BuildingForm.House]],
  [F.Garden, [BuildingForm.Hall, BuildingForm.Customs]],
  [F.Works, [BuildingForm.Factory, BuildingForm.Warehouse, BuildingForm.Power]],
  [F.Allotments, [BuildingForm.Shed]],
];

function inTest(city: CityPackage, node: number): boolean {
  for (let i = node; i >= 0; i = city.parent[i]!) {
    if (city.flags[i]! & Flag.Test) return true;
    if (city.kind[i] === NodeKind.City) return false;
  }
  return false;
}

/**
 * The family of the parks of a district (`square`: the park is the free square of a district of tall buildings,
 * `CityPackage.plazas`). Test project first, then the square, then the kind of building that prevails.
 */
export function districtFamily(city: CityPackage, district: number, square = false): ParkFamily {
  let n = 0;
  const counts = new Map<number, number>();
  for (let c = district + 1; c < city.subtreeEnd[district]!; c = city.subtreeEnd[c]!) {
    if (city.kind[c] !== NodeKind.Building) continue;
    n++;
    const form = formOf(city, c);
    counts.set(form, (counts.get(form) ?? 0) + 1);
  }
  if (n < FAMILY_MIN_BUILDINGS) return square ? F.Fountain : F.Neutral;
  if (inTest(city, district)) return F.Schoolyard;
  if (square) return F.Fountain;
  let best: ParkFamily = F.Neutral;
  let bestCount = 0;
  for (const [family, forms] of FAMILY_FORMS) {
    const count = forms.reduce((sum, f) => sum + (counts.get(f) ?? 0), 0);
    if (count > bestCount) {
      bestCount = count;
      best = family;
    }
  }
  return bestCount >= FAMILY_SHARE * n - 1e-9 ? best : F.Neutral;
}

/** FNV-1a over a text (as `hashText` in scatter.ts, which this module does not import to stay small). */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** What `assignParkStyles` needs of the greens: the rectangles, and which of them are parks, meadows and squares. */
export interface ParkInput {
  count: number;
  rect: ArrayLike<number>;
  owner: ArrayLike<number>;
  /** 1 for a park of a district. */
  park: ArrayLike<number>;
  /** 1 for a meadow of a city. */
  meadow: ArrayLike<number>;
  /** 1 for the park that is the square of a district of tall buildings. */
  square: ArrayLike<number>;
  /** 1 for a green that carries a special place (`special-meadows.ts`): never the city park, no kind. */
  reserved?: ArrayLike<number>;
}

/** The city a node lies in, or -1. */
function cityOf(city: CityPackage, node: number): number {
  for (let i = node; i >= 0; i = city.parent[i]!) if (city.kind[i] === NodeKind.City) return i;
  return -1;
}

/**
 * The style of every rectangle: `ParkStyle` for a park, `CityPark` also for a meadow that is the city park, 0 for
 * everything else (meadows, plazas, brownfields).
 */
export function assignParkStyles(city: CityPackage, input: ParkInput): Uint8Array {
  const out = new Uint8Array(input.count);
  const { rect, owner } = input;
  const w = (r: number) => rect[r * 4 + 2]!;
  const d = (r: number) => rect[r * 4 + 3]!;

  // The city park: the largest green of each city that is large enough, a square of tall buildings excepted.
  const bestOf = new Map<number, number>();
  for (let r = 0; r < input.count; r++) {
    if (!(input.park[r] || input.meadow[r]) || input.square[r] || input.reserved?.[r]) continue;
    if (!styleFits(S.CityPark, w(r), d(r))) continue;
    const c = cityOf(city, owner[r]!);
    if (c < 0) continue;
    const prev = bestOf.get(c);
    if (prev === undefined || w(r) * d(r) > w(prev) * d(prev) + 1e-6) bestOf.set(c, r);
  }
  for (const r of bestOf.values()) out[r] = S.CityPark;

  // Districts with parks, for the neighbour rule: a coarse grid over their lots.
  const lot = city.lot;
  const families = new Map<number, ParkFamily>();
  const cellSize = 64;
  const grid = new Map<string, number[]>();
  const districts: number[] = [];
  for (let r = 0; r < input.count; r++) {
    if (!input.park[r]) continue;
    const g = owner[r]!;
    if (families.has(g)) continue;
    families.set(g, -1 as ParkFamily);
    districts.push(g);
    const ax = Math.floor((lot[g * 4]! - NEIGHBOUR_GAP) / cellSize);
    const az = Math.floor((lot[g * 4 + 1]! - NEIGHBOUR_GAP) / cellSize);
    const bx = Math.floor((lot[g * 4]! + lot[g * 4 + 2]! + NEIGHBOUR_GAP) / cellSize);
    const bz = Math.floor((lot[g * 4 + 1]! + lot[g * 4 + 3]! + NEIGHBOUR_GAP) / cellSize);
    for (let z = az; z <= bz; z++) {
      for (let x = ax; x <= bx; x++) {
        const key = `${x},${z}`;
        const list = grid.get(key);
        if (list) list.push(g);
        else grid.set(key, [g]);
      }
    }
  }
  const neighboursOf = new Map<number, number[]>();
  const neighbours = (g: number): number[] => {
    let list = neighboursOf.get(g);
    if (list) return list;
    const found = new Set<number>();
    const x0 = lot[g * 4]!;
    const z0 = lot[g * 4 + 1]!;
    const x1 = x0 + lot[g * 4 + 2]!;
    const z1 = z0 + lot[g * 4 + 3]!;
    for (let z = Math.floor(z0 / cellSize); z <= Math.floor(z1 / cellSize); z++) {
      for (let x = Math.floor(x0 / cellSize); x <= Math.floor(x1 / cellSize); x++) {
        for (const h of grid.get(`${x},${z}`) ?? []) {
          if (h === g || found.has(h)) continue;
          const gapX = Math.max(0, lot[h * 4]! - x1, x0 - (lot[h * 4]! + lot[h * 4 + 2]!));
          const gapZ = Math.max(0, lot[h * 4 + 1]! - z1, z0 - (lot[h * 4 + 1]! + lot[h * 4 + 3]!));
          if (Math.max(gapX, gapZ) <= NEIGHBOUR_GAP + 1e-6) found.add(h);
        }
      }
    }
    list = [...found];
    neighboursOf.set(g, list);
    return list;
  };

  // Styles in the order of the parks; each avoids the styles its district and its neighbours already have.
  const chosen = new Map<number, ParkStyle[]>();
  const nth = new Map<number, number>();
  for (let r = 0; r < input.count; r++) {
    if (!input.park[r]) continue;
    const g = owner[r]!;
    const k = nth.get(g) ?? 0;
    nth.set(g, k + 1);
    if (out[r] === S.CityPark) continue;
    const family = districtFamily(city, g, input.square[r] === 1);
    const all = FAMILY_STYLES[family];
    const id = city.strings[city.idRef[g]!] ?? String(g);
    const start = (hash(`${id}#park`) + k) % all.length;
    const fitting: ParkStyle[] = [];
    for (let j = 0; j < all.length; j++) {
      const s = all[(start + j) % all.length]!;
      if (styleFits(s, w(r), d(r))) fitting.push(s);
    }
    let style: ParkStyle = S.SingleTree;
    if (fitting.length > 0) {
      const taken = new Set<ParkStyle>(chosen.get(g) ?? []);
      for (const h of neighbours(g)) for (const s of chosen.get(h) ?? []) taken.add(s);
      style = fitting.find((s) => !taken.has(s)) ?? fitting[0]!;
    }
    out[r] = style;
    const list = chosen.get(g);
    if (list) list.push(style);
    else chosen.set(g, [style]);
  }
  return out;
}
