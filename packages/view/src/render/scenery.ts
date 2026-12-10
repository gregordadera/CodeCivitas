/**
 * How each scenery looks (`Scenery` of core: which landscape the land between the cities is shown as). Pure data and
 * one small state, no DOM and no three.js.
 *
 * A scenery replaces colours and the shape of the trees, nothing else: the same surfaces, the same mesh of the
 * mountains, the trees of the belts on the same lattice (a grove keeps them nearer to its knots, so a few more or
 * fewer fit along an edge). So a frame costs the same in every scenery, and a change of the scenery never needs
 * the layout.
 *
 * What a scenery leaves alone: everything inside a city (streets, paving, the kinds of parks, buildings), the ways
 * (roads, decks, planks, their warnings), what stands abroad, and the dusk a lens darkens the land to. Those carry
 * meaning by their colour, and the meaning must read the same in every scenery. The one thing of a city a scenery may
 * touch is its plain green (the green of a park, the meadows of a city, the crowns of its trees): winter frosts it a
 * little, so a city looks of one piece with the snow, while every kind of park keeps its tone and its distance.
 *
 * The scenery that applies is one for the whole window (`activeScenery`), like its language: the legend, the key and
 * the mini map read it where nobody hands them one. The renderers are told (`CityRenderer.setScenery`).
 */

import { DEFAULT_SCENERY, type Scenery } from "@codecivitas/core";

export type { Scenery } from "@codecivitas/core";

type Rgb = readonly [number, number, number];

/** A colour by day and at night, "#rrggbb". */
export interface ColorPair {
  day: string;
  night: string;
}

/**
 * The colours of the theme a scenery may replace: open land, water, the sky overhead and at the horizon, and the plain
 * green of a city (a park, the meadow of a city).
 */
export type SceneryThemeKey = "meadow" | "water" | "skyTop" | "sky" | "park" | "cityGreen";

/** The colours of the landscape (`LAND_COLORS`) a scenery may replace: the grounds, never the ways. */
export type SceneryLandKey = "forest" | "scrub" | "bank" | "shallow" | "sea" | "sand" | "rock" | "pass" | "country";

/** A crown of a tree of a belt: the ring it is widest at (height, radius) and its top, in metres before its size. */
export type CrownShape = readonly [ringY: number, ringRadius: number, top: number];

export interface BeltTrees {
  /** Colours of the crowns of the first shape, and of the second where they differ (a dark cypress among olives). */
  crowns: readonly Rgb[];
  slimCrowns?: readonly Rgb[];
  /** The two shapes a tree takes: the wider one, and the slimmer one. Both have the same number of triangles. */
  wide: CrownShape;
  slim: CrownShape;
  /** Where the crown closes below, in metres. */
  bottom: number;
  /** Share of the trees with the slimmer shape. */
  slimShare: number;
  /** How far a tree may stand from its knot of the lattice, as a share of the pitch: small for rows of a grove. */
  jitter: number;
}

export interface SceneryLook {
  theme: Partial<Record<SceneryThemeKey, ColorPair>>;
  land: Partial<Record<SceneryLandKey, ColorPair>>;
  /** What water mirrors at a flat angle: the sky at the horizon by day, a subdued sky at night. */
  sheen: ColorPair;
  trees: BeltTrees;
  /** Flanks of the mountains from the foot over the shoulders to the top. */
  flanks: readonly [Rgb, Rgb, Rgb];
  /** Between these shares of the width of its strip in height a ridge turns from the colour of the shoulders to the top's. */
  topFrom: number;
  topTo: number;
  /**
   * Crowns of the trees of a city (parks, meadows, avenues) where the scenery has its own: as many as `TREE_COLORS`,
   * so every tree stands where it stands in the default scenery. Absent: `TREE_COLORS`.
   */
  cityTrees?: readonly Rgb[];
}

export const SCENERY_LOOKS: Readonly<Record<Scenery, SceneryLook>> = {
  // Meadows, mixed forest, grey mountains, a sandy beach. Its grounds are `TOWN` and `LAND_COLORS` as they are.
  woodland: {
    theme: {},
    land: {},
    sheen: { day: "#eef2f6", night: "#4f6a86" },
    trees: {
      crowns: [
        [92, 128, 90],
        [104, 136, 96],
        [84, 118, 92],
        [114, 140, 100],
      ],
      wide: [1.75, 1.5, 3.9],
      slim: [1.5, 1.3, 4.3],
      bottom: 1.2,
      slimShare: 0.62,
      jitter: 0.84,
    },
    flanks: [
      [158, 162, 148],
      [166, 164, 154],
      [186, 184, 174],
    ],
    topFrom: 0.45,
    topTo: 0.8,
  },
  // Snow. The forest is pine, dark under its crowns; the rivers run dark between rims of ice, so a bridge and a boat
  // stay what they are; the mountains are blue-grey rock under caps of snow. At night the snow is the lightest ground.
  // The green of the cities is frosted: a little paler and greyer than in the woodland, still a green, and as far from
  // every kind of park as before (`scenery.test.ts`).
  winter: {
    theme: {
      meadow: { day: "#e7edf1", night: "#2f3a45" },
      water: { day: "#7fa9c6", night: "#164669" },
      skyTop: { day: "#c2d2e2", night: "#0b111d" },
      sky: { day: "#eceff3", night: "#141d2b" },
      park: { day: "#b5d1ac", night: "#263931" },
      cityGreen: { day: "#bfd4bb", night: "#283534" },
    },
    land: {
      forest: { day: "#a9c3b8", night: "#1a2b2a" },
      scrub: { day: "#c9dad5", night: "#22322f" },
      bank: { day: "#f6f9fb", night: "#434e59" },
      shallow: { day: "#c6dcea", night: "#2d5873" },
      sea: { day: "#7aa3be", night: "#13364f" },
      sand: { day: "#d3e0e8", night: "#38444f" },
      rock: { day: "#a7b3bf", night: "#3c454e" },
      pass: { day: "#c9c2b2", night: "#3d3b33" },
      country: { day: "#d9e0e5", night: "#27303a" },
    },
    sheen: { day: "#f1f4f7", night: "#4a6480" },
    trees: {
      // Pines, one in five heavy with snow.
      crowns: [
        [62, 98, 88],
        [74, 108, 94],
        [58, 90, 86],
        [84, 116, 100],
        [190, 208, 210],
      ],
      wide: [1.25, 1.3, 4.2],
      slim: [1.1, 1.0, 4.6],
      bottom: 0.9,
      slimShare: 0.5,
      jitter: 0.84,
    },
    // Rock below, snow only on the upper half: white mountains on white land would hide the border of the solution.
    flanks: [
      [132, 145, 160],
      [160, 173, 187],
      [243, 246, 250],
    ],
    topFrom: 0.42,
    topTo: 0.7,
    // The trees of the city a third of the way towards frost.
    cityTrees: [
      [128, 171, 123],
      [141, 179, 127],
      [117, 161, 126],
      [153, 183, 132],
    ],
  },
  // Dry grass and warm light. The belt is an olive grove, planted in rows, with a dark cypress here and there; the
  // banks are terracotta, the mountains pale limestone, the coast rock instead of sand. The grove is the silvery
  // green of olive leaves, not a yellow one: that is the tone of a kind of park on the map.
  south: {
    theme: {
      meadow: { day: "#e4dcb8", night: "#2a261a" },
      water: { day: "#8fc3d6", night: "#1c4660" },
      skyTop: { day: "#afd0ee", night: "#0b111d" },
      sky: { day: "#efece4", night: "#141d2b" },
    },
    land: {
      forest: { day: "#a8b39a", night: "#1c2b1b" },
      scrub: { day: "#c9cba9", night: "#22291b" },
      bank: { day: "#d9b99a", night: "#3f3027" },
      shallow: { day: "#b4dbe2", night: "#27566c" },
      sea: { day: "#6fb0c9", night: "#15394c" },
      sand: { day: "#c4baa8", night: "#38352e" },
      rock: { day: "#bcb5a6", night: "#35342f" },
      pass: { day: "#d2bf9c", night: "#3d3526" },
      country: { day: "#dbd6c2", night: "#25251f" },
    },
    sheen: { day: "#f3f1ea", night: "#4f6a86" },
    trees: {
      // Olive crowns, a little darker than their ground so a grove reads as trees by day and stays quiet at night.
      crowns: [
        [116, 132, 98],
        [128, 140, 106],
        [108, 124, 94],
        [122, 132, 92],
      ],
      slimCrowns: [
        [66, 96, 72],
        [74, 102, 76],
      ],
      wide: [1.9, 1.75, 3.0],
      slim: [1.0, 0.6, 4.9],
      bottom: 1.3,
      slimShare: 0.16,
      jitter: 0.34,
    },
    flanks: [
      [170, 158, 138],
      [196, 186, 166],
      [234, 229, 216],
    ],
    topFrom: 0.4,
    topTo: 0.75,
  },
};

let active: Scenery = DEFAULT_SCENERY;

/** The scenery of this window. */
export function activeScenery(): Scenery {
  return active;
}

/** Sets the scenery of this window; true when it changed. */
export function setActiveScenery(scenery: Scenery): boolean {
  if (scenery === active) return false;
  active = scenery;
  return true;
}
