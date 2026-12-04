/**
 * Words of the landscape in the language of the window. Core writes them in English (`LANDSCAPE_TEXT`,
 * `CROSSING_TEXT`, `AGAINST_FLOW_TEXT`, `NO_BRIDGE_TEXT`), the words of the legend, the map and `look`; the window says
 * the same in German. A legend is "word: meaning; more", as in core, so the key can split it. A test fails when core
 * adds a kind of landscape or crossing without German words here.
 */

import {
  AGAINST_FLOW_TEXT,
  Crossing,
  CROSSING_TEXT,
  Landscape,
  LANDSCAPE_TEXT,
  NO_BRIDGE_TEXT,
} from "@codecivitas/core";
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

export const LANDSCAPE_TEXT_L: Readonly<Record<Landscape, LandscapeWords>> = localTable(() => (locale() === "de" ? LANDSCAPE_TEXT_DE : englishTable(LANDSCAPE_TEXT)));
export const CROSSING_TEXT_L: Readonly<Record<Crossing, CrossingWords>> = localTable(() => (locale() === "de" ? CROSSING_TEXT_DE : englishTable(CROSSING_TEXT)));

/** "against the flow: depends on a project further north, a higher layer" in the language of the window. */
export function againstFlowText(): string {
  return locale() === "de" ? AGAINST_FLOW_TEXT_DE : english(AGAINST_FLOW_TEXT);
}

/** "no bridge: the two folders do not depend on each other" in the language of the window. */
export function noBridgeText(): string {
  return locale() === "de" ? NO_BRIDGE_TEXT_DE : english(NO_BRIDGE_TEXT);
}
