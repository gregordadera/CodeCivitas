/**
 * The scenery: which landscape the land between the cities is shown as. The user picks one per solution.
 *
 * A scenery changes the picture and nothing else. The layout does not know it: the same areas and the same crossings
 * (`landscape.ts`) lie in the same places whatever the scenery, so a city keeps every lot when its scenery changes.
 *
 * Every scenery says the same with the same four borders, so whoever can read one can read all of them:
 *
 * | Border                         | woodland  | winter        | south               |
 * | ------------------------------ | --------- | ------------- | ------------------- |
 * | belt around a city             | forest    | pine forest   | olive grove         |
 * | around a region                | water     | icy water     | water               |
 * | three sides of the land        | mountains | snow mountains| limestone mountains |
 * | fourth side, the way in        | coast     | icy coast     | rocky coast         |
 *
 * Water stays water and a way stays what it is (road, bridge, ferry, footbridge) in every scenery: ships, boats and
 * bridges need no second meaning. What a border means is the same sentence everywhere; only its name follows the
 * scenery, so the legend, the key and `look` name what is on the screen.
 */

import { Crossing, CROSSING_TEXT, Landscape, LANDSCAPE_TEXT } from "./landscape.js";

/** The sceneries, the first being the one a solution has until the user picks another. */
export const SCENERIES = ["woodland", "winter", "south"] as const;
export type Scenery = (typeof SCENERIES)[number];

/** The scenery of a solution nobody chose one for, and of everything stored before there was a choice. */
export const DEFAULT_SCENERY: Scenery = "woodland";

export function isScenery(value: unknown): value is Scenery {
  return typeof value === "string" && (SCENERIES as readonly string[]).includes(value);
}

/** The scenery a stored value means; anything unknown, and nothing at all, is the default. */
export function sceneryOf(value: unknown): Scenery {
  return isScenery(value) ? value : DEFAULT_SCENERY;
}

/** Name of a scenery and what it looks like, in one line each. */
export const SCENERY_TEXT: Record<Scenery, { name: string; line: string }> = {
  woodland: { name: "Woodland", line: "green meadows, forest, rivers, grey mountains, a sandy coast" },
  winter: { name: "Winter", line: "snow, pine forest, dark rivers with ice along the banks, white mountains" },
  south: { name: "South", line: "dry grass, olive groves with cypresses, pale rock, a rocky coast" },
};

type LandscapeWords = Record<Landscape, { word: string; legend: string }>;
type CrossingWords = Record<Crossing, { word: string; many: string; legend: string }>;

/** The names of the four borders in a scenery. What they mean is the same in all of them. */
const BORDER_WORDS: Record<Scenery, Record<Landscape, string>> = {
  woodland: {
    [Landscape.Forest]: LANDSCAPE_TEXT[Landscape.Forest].word,
    [Landscape.Water]: LANDSCAPE_TEXT[Landscape.Water].word,
    [Landscape.Mountains]: LANDSCAPE_TEXT[Landscape.Mountains].word,
    [Landscape.Coast]: LANDSCAPE_TEXT[Landscape.Coast].word,
  },
  winter: {
    [Landscape.Forest]: "pine forest",
    [Landscape.Water]: "icy water",
    [Landscape.Mountains]: "snow mountains",
    [Landscape.Coast]: "icy coast",
  },
  south: {
    [Landscape.Forest]: "olive grove",
    [Landscape.Water]: "water",
    [Landscape.Mountains]: "limestone mountains",
    [Landscape.Coast]: "rocky coast",
  },
};

/** What a legend says after its word: "forest: separate projects" → "separate projects". */
function meaningOf(legend: string): string {
  const at = legend.indexOf(": ");
  return at < 0 ? "" : legend.slice(at + 2);
}

/**
 * A legend of the form "word: meaning" with the names of another scenery: built from the legend of the default
 * scenery, so the meaning is the same sentence by construction.
 */
export function legendIn(legend: string, word: string): string {
  const meaning = meaningOf(legend);
  return meaning ? `${word}: ${meaning}` : word;
}

/**
 * The legend of a road with the name of the belt it runs through: "road through the forest: …" becomes "road through
 * the olive grove: …". `through` is the belt's name in the default scenery, `belt` its name in this one.
 */
export function roadLegendIn(legend: string, through: string, belt: string): string {
  const at = legend.indexOf(": ");
  const head = at < 0 ? legend : legend.slice(0, at);
  return legendIn(legend, head.replace(through, belt));
}

const landscapeWords = new Map<Scenery, LandscapeWords>();
const crossingWords = new Map<Scenery, CrossingWords>();

/** `LANDSCAPE_TEXT` in the names of a scenery; for the default scenery `LANDSCAPE_TEXT` itself. */
export function landscapeText(scenery: Scenery = DEFAULT_SCENERY): LandscapeWords {
  if (scenery === DEFAULT_SCENERY) return LANDSCAPE_TEXT;
  let words = landscapeWords.get(scenery);
  if (!words) {
    const names = BORDER_WORDS[scenery];
    const of = (kind: Landscape) => ({ word: names[kind], legend: legendIn(LANDSCAPE_TEXT[kind].legend, names[kind]) });
    words = {
      [Landscape.Forest]: of(Landscape.Forest),
      [Landscape.Water]: of(Landscape.Water),
      [Landscape.Mountains]: of(Landscape.Mountains),
      [Landscape.Coast]: of(Landscape.Coast),
    };
    landscapeWords.set(scenery, words);
  }
  return words;
}

/**
 * `CROSSING_TEXT` in the names of a scenery; for the default scenery `CROSSING_TEXT` itself. A way is called the
 * same everywhere; only the road names the belt it runs through.
 */
export function crossingText(scenery: Scenery = DEFAULT_SCENERY): CrossingWords {
  if (scenery === DEFAULT_SCENERY) return CROSSING_TEXT;
  let words = crossingWords.get(scenery);
  if (!words) {
    const road = CROSSING_TEXT[Crossing.Road];
    words = {
      ...CROSSING_TEXT,
      [Crossing.Road]: { ...road, legend: roadLegendIn(road.legend, BORDER_WORDS[DEFAULT_SCENERY][Landscape.Forest], BORDER_WORDS[scenery][Landscape.Forest]) },
    };
    crossingWords.set(scenery, words);
  }
  return words;
}
