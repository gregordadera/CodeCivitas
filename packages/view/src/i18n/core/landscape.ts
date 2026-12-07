/**
 * Words of the landscape in the language of the window. Core writes them in English (`LANDSCAPE_TEXT`,
 * `CROSSING_TEXT`, `AGAINST_FLOW_TEXT`, `NO_BRIDGE_TEXT`), the words of the legend, the map and `look`; the window says
 * the same in German. A legend is "word: meaning; more", as in core, so the key can split it. A test fails when core
 * adds a kind of landscape or crossing without German words here.
 *
 * The borders are named as the scenery of the window shows them (`activeScenery`): a belt is a forest, a pine forest
 * or an olive grove. What a border means is the same sentence in every scenery, in both languages: the names of
 * another scenery are put into the legends of the default one (`legendIn`, `roadLegendIn` of core).
 */

import {
  AGAINST_FLOW_TEXT,
  Crossing,
  crossingText,
  DEFAULT_SCENERY,
  Landscape,
  landscapeText,
  legendIn,
  NO_BRIDGE_TEXT,
  roadLegendIn,
  SCENERY_TEXT,
  type Scenery,
} from "@codecivitas/core";
import { activeScenery } from "../../render/scenery.js";
import { localTable, locale } from "../i18n.js";
import { english, englishTable } from "./english.js";

type LandscapeWords = { word: string; legend: string };
type CrossingWords = { word: string; many: string; legend: string };

export const LANDSCAPE_TEXT_DE: Readonly<Record<Landscape, LandscapeWords>> = {
  [Landscape.Forest]: { word: "Wald", legend: "Wald: getrennte Projekte; je breiter, desto weniger teilen sie" },
  [Landscape.Water]: { word: "Wasser", legend: "Wasser: die Grenze eines Solution-Ordners" },
  [Landscape.Mountains]: { word: "Berge", legend: "Berge: die Grenze der Solution; dahinter liegt das Ausland" },
  [Landscape.Coast]: { word: "Küste", legend: "Küste: der Weg herein für fremden Code" },
};

export const CROSSING_TEXT_DE: Readonly<Record<Crossing, CrossingWords>> = {
  [Crossing.Road]: { word: "Straße", many: "Straßen", legend: "Straße durch den Wald: eine Abhängigkeit zwischen zwei Projekten" },
  [Crossing.Bridge]: { word: "Brücke", many: "Brücken", legend: "Brücke: eine Abhängigkeit zwischen zwei Ordnern; je breiter, desto stärker" },
  [Crossing.Ferry]: { word: "Fähre", many: "Fähren", legend: "Fähre: die einzige, schwache Abhängigkeit zwischen zwei Ordnern" },
  [Crossing.Footbridge]: { word: "Steg", many: "Stege", legend: "Steg mit Tor: InternalsVisibleTo, eine Hintertür in das Innere" },
};

export const AGAINST_FLOW_TEXT_DE = "gegen den Strom: hängt von einem Projekt weiter im Norden ab, einer höheren Schicht";
export const NO_BRIDGE_TEXT_DE = "keine Brücke: die beiden Ordner hängen nicht voneinander ab";

/** Name of a scenery and what it looks like, in German (`SCENERY_TEXT` of core). */
export const SCENERY_TEXT_DE: Readonly<Record<Scenery, { name: string; line: string }>> = {
  woodland: { name: "Wald und Wiese", line: "grüne Wiesen, Wald, Flüsse, graue Berge, ein Sandstrand" },
  winter: { name: "Winter", line: "Schnee, Nadelwald, dunkle Flüsse mit Eis an den Ufern, weiße Berge" },
  south: { name: "Süden", line: "trockenes Gras, Olivenhaine mit Zypressen, heller Fels, eine Felsküste" },
};

/** The German names of the four borders in every scenery. */
export const BORDER_WORDS_DE: Readonly<Record<Scenery, Readonly<Record<Landscape, string>>>> = {
  woodland: {
    [Landscape.Forest]: LANDSCAPE_TEXT_DE[Landscape.Forest].word,
    [Landscape.Water]: LANDSCAPE_TEXT_DE[Landscape.Water].word,
    [Landscape.Mountains]: LANDSCAPE_TEXT_DE[Landscape.Mountains].word,
    [Landscape.Coast]: LANDSCAPE_TEXT_DE[Landscape.Coast].word,
  },
  winter: {
    [Landscape.Forest]: "Nadelwald",
    [Landscape.Water]: "eisiges Wasser",
    [Landscape.Mountains]: "Schneeberge",
    [Landscape.Coast]: "Eisküste",
  },
  south: {
    [Landscape.Forest]: "Olivenhain",
    [Landscape.Water]: "Wasser",
    [Landscape.Mountains]: "Kalkberge",
    [Landscape.Coast]: "Felsküste",
  },
};

/** The German words of the borders in a scenery; the meaning after the word is that of `LANDSCAPE_TEXT_DE`. */
export function landscapeTextDe(scenery: Scenery): Readonly<Record<Landscape, LandscapeWords>> {
  if (scenery === DEFAULT_SCENERY) return LANDSCAPE_TEXT_DE;
  const names = BORDER_WORDS_DE[scenery];
  const of = (kind: Landscape): LandscapeWords => ({ word: names[kind], legend: legendIn(LANDSCAPE_TEXT_DE[kind].legend, names[kind]) });
  return { [Landscape.Forest]: of(Landscape.Forest), [Landscape.Water]: of(Landscape.Water), [Landscape.Mountains]: of(Landscape.Mountains), [Landscape.Coast]: of(Landscape.Coast) };
}

/** The German words of the ways in a scenery: the road names the belt it runs through. */
export function crossingTextDe(scenery: Scenery): Readonly<Record<Crossing, CrossingWords>> {
  if (scenery === DEFAULT_SCENERY) return CROSSING_TEXT_DE;
  const road = CROSSING_TEXT_DE[Crossing.Road];
  return { ...CROSSING_TEXT_DE, [Crossing.Road]: { ...road, legend: roadLegendIn(road.legend, LANDSCAPE_TEXT_DE[Landscape.Forest].word, BORDER_WORDS_DE[scenery][Landscape.Forest]) } };
}

/** A table that follows the scenery of the window and its language. */
function sceneryTable<K extends string | number, V>(make: (scenery: Scenery) => Readonly<Record<K, V>>): Readonly<Record<K, V>> {
  const tables = new Map<Scenery, Readonly<Record<K, V>>>();
  const table = (): Record<PropertyKey, unknown> => {
    const scenery = activeScenery();
    let t = tables.get(scenery);
    if (!t) tables.set(scenery, (t = localTable(() => make(scenery))));
    return t as Record<PropertyKey, unknown>;
  };
  return new Proxy({} as Record<K, V>, {
    get: (_t, key) => table()[key],
    has: (_t, key) => key in table(),
    ownKeys: () => Reflect.ownKeys(table()),
    getOwnPropertyDescriptor: (_t, key) => Reflect.getOwnPropertyDescriptor(table(), key),
  });
}

export const LANDSCAPE_TEXT_L: Readonly<Record<Landscape, LandscapeWords>> = sceneryTable((scenery) => (locale() === "de" ? landscapeTextDe(scenery) : englishTable(landscapeText(scenery))));
export const CROSSING_TEXT_L: Readonly<Record<Crossing, CrossingWords>> = sceneryTable((scenery) => (locale() === "de" ? crossingTextDe(scenery) : englishTable(crossingText(scenery))));

/** "Winter", "Süden": the name of a scenery in the language of the window. */
export function sceneryName(scenery: Scenery): string {
  return locale() === "de" ? SCENERY_TEXT_DE[scenery].name : english(SCENERY_TEXT[scenery].name);
}

/** What a scenery looks like, in one line, in the language of the window. */
export function sceneryLine(scenery: Scenery): string {
  return locale() === "de" ? SCENERY_TEXT_DE[scenery].line : english(SCENERY_TEXT[scenery].line);
}

/** "against the flow: depends on a project further north, a higher layer" in the language of the window. */
export function againstFlowText(): string {
  return locale() === "de" ? AGAINST_FLOW_TEXT_DE : english(AGAINST_FLOW_TEXT);
}

/** "no bridge: the two folders do not depend on each other" in the language of the window. */
export function noBridgeText(): string {
  return locale() === "de" ? NO_BRIDGE_TEXT_DE : english(NO_BRIDGE_TEXT);
}
