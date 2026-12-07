/**
 * Colours of the townscape in one place: ground, water, green, windows, doors, trees, people, cars. Pure data, so
 * the renderer (`three/theme.ts`), the mini map and the legend read the same values, and a night palette
 * can be added next to it.
 *
 * All colours are display-space "#rrggbb". `TOWN` is the day; `TOWN_NIGHT` and `NIGHT_TONE` are the night of dark
 * mode; `TOWN_DUSK` holds what the same things turn into while a lens darkens the city.
 *
 * The open land, the water, the sky and the grounds of the landscape depend on the scenery (`scenery.ts`): `TOWN` and
 * `LAND_COLORS` are those of the default scenery, `townColor` and `landPair` answer for any.
 */

import { activeScenery, SCENERY_LOOKS, type ColorPair, type Scenery, type SceneryLandKey } from "./scenery.js";

export const TOWN = {
  /** Sky straight overhead; the horizon is `THEME.sky`, which is also the fog. */
  skyTop: "#b9d3ec",
  /** Open land outside the cities: a meadow. */
  meadow: "#d0debf",
  /** Water along the border of a region. */
  water: "#9fc6e0",
  /** Street level of a city (asphalt) and ground of a district (paving); both are tinted with the project colour. */
  street: "#b6bcc3",
  paving: "#e6e8eb",
  /** Free building land: a park in a district, a meadow in a city; the paths through a park. */
  park: "#b4d6a0",
  cityGreen: "#c6dfb3",
  path: "#ece4cf",
  /** The square around a landmark. */
  plaza: "#efe7d6",
  /** Brownfield: the lot of a type that was removed. */
  gravel: "#cbc3b3",
  /** Glass, and glass lit from inside: at night, in the windows of buildings that other types refer to. */
  window: "#51677f",
  windowLit: "#e3b970",
  door: "#6b4a33",
  /** Band, lantern and cap of a landmark. */
  landmark: "#e0ad3a",
  flag: "#d94f3d",
  /** Trees: trunk; crowns take one of `TREE_COLORS`. */
  trunk: "#8b6b4c",
  /** People: heads; clothes take one of `PEOPLE_COLORS`. */
  skin: "#f1cba6",
  /** Cars: windows and wheels; bodies take one of `CAR_COLORS`. */
  carGlass: "#35424f",
  /** Soft shadow at the foot of a building. */
  shadow: "#27313c",
  /** The airport in the land beyond the land: asphalt of runway and taxiway, concrete of the apron. */
  runway: "#8f969e",
  taxiway: "#a5acb4",
  apron: "#d6d9dc",
} as const;

export const TOWN_DUSK = {
  /** Overhead: the blue hour in light mode, nearly black in dark mode (deep dusk). */
  skyTop: "#0c1a2e",
  skyTopDeep: "#030406",
  water: "#0f1d33",
  green: "#101b1f",
  stone: "#18202e",
  tree: "#18221f",
} as const;

/**
 * The night: the same town in dark mode while nobody asks a question. Dark, but everything stays
 * readable: the ground is the darkest, districts are lighter than their streets, water and green keep their hue.
 * Nothing glows except the windows of buildings that other types refer to (`windowLit`).
 *
 * Listed is what has a colour of its own. Whatever takes its colour from the model (buildings in the colour of
 * their project, the tint of a district, people, cars, crowns of trees) and the details drawn on them (glass,
 * doors, the gold of a landmark) is graded with `NIGHT_TONE` instead, so it keeps its hue and loses its light.
 */
export const TOWN_NIGHT: Partial<Record<keyof typeof TOWN, string>> = {
  skyTop: "#0b111d",
  meadow: "#17211f",
  water: "#1e4262",
  street: "#22272f",
  paving: "#343b46",
  park: "#22392b",
  cityGreen: "#1e3026",
  path: "#4b4a40",
  plaza: "#46433c",
  gravel: "#3b3833",
  shadow: "#05070a",
  /** The apron is lit at night: lighter than the land around it. */
  runway: "#1b1f26",
  taxiway: "#20252d",
  apron: "#2e343e",
};

/**
 * The night as a grade: `colour * mul + add`, per channel. Darker, a little cooler, with a floor so that even a
 * black building stands out from the ground. The shaders apply it as one multiply-add (`uTone`, `uToneAdd`).
 */
export const NIGHT_TONE = {
  mul: [0.56, 0.6, 0.68],
  add: [0.022, 0.03, 0.046],
} as const;

/**
 * The colour of the agents, as the cockpit uses it (`--agent` of the window): the light of an agent that works at
 * the airport, and the fin of its aircraft. Darker by day, lighter on the dark ground of the night.
 */
export const AGENT_COLOR = { day: "#6b4fbb", night: "#b9a5ff" } as const;

/** What stands and is painted at the airport. The night grades the solid parts like the buildings of the city. */
export const AIRPORT_COLORS = {
  wall: "#e4e7ea",
  shaft: "#d9dde1",
  roof: "#aeb5bd",
  bridge: "#c9ced4",
  metal: "#7c848d",
  aircraft: "#f3f3ef",
  marking: "#f1efe8",
  markingNight: "#9aa2ab",
  taxiLine: "#dcb84a",
  taxiLineNight: "#8a7a3c",
} as const;

/**
 * The landscape between the cities and the land abroad, by day and at night. Muted on purpose: the
 * buildings stay the main thing, the landscape is the map they stand on. What stands (walls, boats, warehouses)
 * is graded at night like the buildings; these pairs are for the ground, which has a night colour of its own.
 */
export const LAND_COLORS = {
  /** Forest floor, and the scrub along its edge. */
  forest: { day: "#96b488", night: "#17271e" },
  scrub: { day: "#b6caa3", night: "#1a2a21" },
  /** Bank of a river, and the shallow water along it. */
  bank: { day: "#d6d1b3", night: "#2c3129" },
  shallow: { day: "#b9d6e7", night: "#285172" },
  /** The sea beyond the coast, the beach, the dune between beach and land. */
  sea: { day: "#8db8d5", night: "#17364f" },
  sand: { day: "#e7debf", night: "#3a382f" },
  /** Mountains: the ground they stand on; their flanks take `ROCK_COLORS`. */
  rock: { day: "#aaab9f", night: "#272b2c" },
  /** A road through the forest, the deck of a bridge, their markings. */
  road: { day: "#a4aab1", night: "#262b33" },
  deck: { day: "#dad8d0", night: "#3b4049" },
  deckWall: { day: "#c6c4bb", night: "#3b4049" },
  marking: { day: "#f1efe8", night: "#8f96a0" },
  /** The line a ferry follows over the water. */
  ferry: { day: "#f6f8fa", night: "#9db4c8" },
  /** Planks of a footbridge and of a landing stage, the leaf of a gate. */
  wood: { day: "#b38d61", night: "#4a3c2c" },
  gateLeaf: { day: "#7a5a3c", night: "#3a2c20" },
  /** A way against the flow, a way inside a cycle. */
  warn: { day: "#e0a21b", night: "#e0a21b" },
  warnCycle: { day: "#c9483f", night: "#d9584e" },
  /** Harbour: the quay. */
  quay: { day: "#d0d3d5", night: "#30353d" },
  /** The floor of a pass through the mountains, and the way beyond it. */
  pass: { day: "#c6bca2", night: "#35332d" },
  /** A neighbour country and the plot of a city in fog. */
  country: { day: "#ccd3c9", night: "#1b2225" },
  plot: { day: "#dde0e1", night: "#252b31" },
  /** Fog over what is not known. */
  fog: { day: "#f3f5f7", night: "#3b4757" },
  fogCity: { day: "#c3c9cf", night: "#39414b" },
  /** A barrier that is down, and its stripes. */
  barrier: { day: "#d14536", night: "#e25545" },
  barrierWhite: { day: "#f2f0ea", night: "#a9afb6" },
  /** Posts, lamps and their light. */
  metal: { day: "#7c848d", night: "#4a5058" },
  lamp: { day: "#f6d998", night: "#f6d998" },
  /** Ferry boat. */
  boat: { day: "#ebe8de", night: "#7f858c" },
  boatCabin: { day: "#6f8ea6", night: "#3d4f5e" },
} as const;

/** A colour of the landscape by day and at night in a scenery: its own where it has one, else `LAND_COLORS`. */
export function landPair(key: keyof typeof LAND_COLORS, scenery: Scenery = activeScenery()): ColorPair {
  return (SCENERY_LOOKS[scenery].land as Partial<Record<string, ColorPair>>)[key] ?? LAND_COLORS[key];
}

/** Every key a scenery may replace is a colour of the landscape. */
export const SCENERY_LAND_KEYS: readonly (SceneryLandKey & keyof typeof LAND_COLORS)[] = ["forest", "scrub", "bank", "shallow", "sea", "sand", "rock", "pass", "country"];

/** Crowns of the trees of a forest in the default scenery: lower and more muted than the trees of the city. */
export const FOREST_COLORS: readonly Rgb[] = SCENERY_LOOKS.woodland.trees.crowns;

/** Flanks of the mountains from the foot to the top in the default scenery. */
export const ROCK_COLORS: readonly Rgb[] = SCENERY_LOOKS.woodland.flanks;

/** Walls and roofs of the warehouses in the harbour, containers of a stack: a few muted colours, chosen by the name of the package. */
export const WAREHOUSE_COLORS: readonly Rgb[] = [
  [201, 178, 142],
  [186, 142, 126],
  [162, 176, 183],
  [172, 182, 158],
  [194, 188, 176],
];
export const WAREHOUSE_ROOF: Rgb = [128, 132, 140];
export const CONTAINER_COLORS: readonly Rgb[] = [
  [178, 104, 82],
  [98, 134, 162],
  [112, 152, 124],
  [198, 164, 80],
  [140, 144, 154],
];
/** The mark of a package that is used in more than one version. */
export const DRIFT_COLOR: Rgb = [214, 150, 40];

export type Rgb = readonly [number, number, number];

/** A colour as the night shows it (`NIGHT_TONE`); bytes in, bytes out. */
export function nightTone(rgb: Rgb): [number, number, number] {
  const channel = (k: 0 | 1 | 2) => Math.max(0, Math.min(255, Math.round(rgb[k] * NIGHT_TONE.mul[k] + NIGHT_TONE.add[k] * 255)));
  return [channel(0), channel(1), channel(2)];
}

/**
 * A colour of the townscape as "#rrggbb" for the time of day: by day `TOWN`, at night `TOWN_NIGHT`, or the day
 * colour graded like the buildings if the night has no colour of its own for it. For legends and the mini map. The
 * open land, the water and the sky overhead are those of the scenery.
 */
export function townColor(key: keyof typeof TOWN, night = false, scenery: Scenery = activeScenery()): string {
  const scenic = (SCENERY_LOOKS[scenery].theme as Partial<Record<string, ColorPair>>)[key];
  if (scenic) return night ? scenic.night : scenic.day;
  if (!night) return TOWN[key];
  const own = TOWN_NIGHT[key];
  if (own !== undefined) return own;
  // The light inside a window is the one thing the night does not darken.
  if (key === "windowLit") return TOWN.windowLit;
  return `#${nightTone(townRgb(TOWN[key])).map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** Few, friendly colours for what stands around; chosen per instance from its ID. */
export const TREE_COLORS: readonly Rgb[] = [
  [104, 158, 92],
  [122, 170, 98],
  [88, 144, 96],
  [140, 176, 104],
];
export const PEOPLE_COLORS: readonly Rgb[] = [
  [214, 96, 77],
  [67, 133, 190],
  [240, 180, 70],
  [92, 160, 130],
  [150, 110, 170],
  [90, 100, 120],
];
export const CAR_COLORS: readonly Rgb[] = [
  [206, 78, 66],
  [60, 120, 180],
  [240, 240, 236],
  [250, 196, 60],
  [80, 90, 104],
];

/** "#rrggbb" → bytes; mid grey for anything else. */
export function townRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  return m ? [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)] : [128, 128, 128];
}
