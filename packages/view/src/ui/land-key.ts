/**
 * The landscape and the land abroad in the legend and in the key to the city, without DOM.
 *
 * Only what this city shows is named: no ferry without a ferry, no closed crossing without one. The words are those
 * of `core` (`LANDSCAPE_TEXT`, `CROSSING_TEXT`, `ABROAD_TEXT`), so the legend, the map and `look` say the same; what
 * `core` has no word for (how a thing looks in this renderer) is said here. A missing bridge only means something
 * when the layout placed every crossing (`crossingsComplete`): only then the key says so.
 */

import {
  Crossing,
  Flag,
  hasAbroad,
  hasLandscape,
  Landscape,
  landscapeAreas,
  NodeKind,
  summarizeAbroad,
  summarizeLandscape,
  type CityPackage,
} from "@codecivitas/core";
import { activeScenery, type Scenery } from "../render/scenery.js";
import { DRIFT_COLOR, landPair, type LAND_COLORS } from "../render/town-colors.js";
import type { KeyEntry, KeySection, LegendItem } from "./panels.js";
import { messages } from "../i18n/i18n.js";
import { ABROAD_TEXT_L as ABROAD_TEXT } from "../i18n/core/abroad.js";
import {
  againstFlowText,
  CROSSING_TEXT_L as CROSSING_TEXT,
  LANDSCAPE_TEXT_L as LANDSCAPE_TEXT,
  noBridgeText,
  sceneryLine,
  sceneryName,
} from "../i18n/core/landscape.js";

const m = messages("land.key", {
  approximate: { en: "approximate: read from the project files, not evaluated by a build", de: "ungefähr: aus den Projektdateien gelesen, nicht von einem Build ausgewertet" },
  fogWord: { en: "fog over a city", de: "Nebel über einer Stadt" },
  fogMeaning: { en: "project that could not be analysed: nothing is known about what stands there", de: "Projekt, das nicht analysiert werden konnte: Was dort steht, ist unbekannt" },
  landscape: { en: "Landscape", de: "Landschaft" },
  sceneryMeaning: {
    en: "the landscape of this solution: {line}. Every landscape means the same; Settings offers the others",
    de: "die Landschaft dieser Solution: {line}. Jede Landschaft bedeutet dasselbe; die Einstellungen bieten die anderen",
  },
  ferryLook: { en: "a small boat at a landing stage, a dashed line over the water", de: "ein kleines Boot an einem Anleger, eine gestrichelte Linie über das Wasser" },
  footbridgeLook: { en: "narrow planks, a gate in the middle", de: "schmale Planken, in der Mitte ein Tor" },
  againstLook: { en: "yellow stripes along the way and a warning triangle at both ends", de: "gelbe Streifen entlang des Wegs und ein Warndreieck an beiden Enden" },
  cycleWord: { en: "inside a cycle", de: "in einem Zyklus" },
  cycleMeaning: { en: "the projects at both ends depend on each other", de: "die Projekte an beiden Enden hängen voneinander ab" },
  cycleLook: { en: "red stripes along the way and a red diamond at both ends", de: "rote Streifen entlang des Wegs und eine rote Raute an beiden Enden" },
  roads: { en: "Roads and bridges", de: "Straßen und Brücken" },
  warehouseLook: { en: "a hall with a gable roof and a door", de: "eine Halle mit Satteldach und Tor" },
  containerLook: { en: "a few boxes on top of each other", de: "ein paar Kisten übereinander" },
  driftWord: { en: "orange band and ridge, orange box on top", de: "oranges Band und oranger First, orange Kiste obenauf" },
  driftMeaning: { en: "the package is used in more than one version", de: "das Paket wird in mehr als einer Version benutzt" },
  countryLook: { en: "a pale field with a dashed border and a sign with its name", de: "ein blasses Feld mit gestricheltem Rand und einem Schild mit dem Namen" },
  fogCityLook: { en: "all alike: grey blocks in fog", de: "alle gleich: graue Blöcke im Nebel" },
  ruinWord: { en: "ruin in fog", de: "Ruine im Nebel" },
  ruinMeaning: { en: "the file of the project outside the solution is missing", de: "die Datei des Projekts außerhalb der Solution fehlt" },
  outlineWord: { en: "outlines in fog", de: "Umrisse im Nebel" },
  outlineMeaning: { en: "nobody checked whether the file of the project exists", de: "niemand hat geprüft, ob die Datei des Projekts existiert" },
  gateLook: { en: "a pass through the mountains, a booth, the barrier up", de: "ein Pass durch die Berge, ein Häuschen, die Schranke oben" },
  closedLook: {
    en: "red and white barrier across the way, a warning triangle, a red lamp; click it for the reason",
    de: "rot-weiße Schranke quer über dem Weg, ein Warndreieck, eine rote Lampe; ein Klick nennt den Grund",
  },
  offMapWord: { en: "not on the map", de: "nicht auf der Karte" },
  offMapMeaning: {
    en: { one: "{count} road or crossing found no room; `look` lists it", other: "{count} roads or crossings found no room; `look` lists them" },
    de: { one: "{count} Straße oder Übergang fand keinen Platz; `look` nennt sie", other: "{count} Straßen oder Übergänge fanden keinen Platz; `look` nennt sie" },
  },
  abroad: { en: "Abroad", de: "Ausland" },
  harbourLine: { en: "harbour: packages", de: "Hafen: Pakete" },
  fogLine: { en: "fog: outside the solution", de: "Nebel: außerhalb der Solution" },
  barrierLine: { en: "barrier down: {word}", de: "Schranke unten: {word}" },
  approximateLine: { en: "abroad: approximate", de: "Ausland: ungefähr" },
});

/** A colour of the landscape by day or at night, for the samples: that of the scenery of the window. */
export function landColor(key: keyof typeof LAND_COLORS, night = false, scenery: Scenery = activeScenery()): string {
  const pair = landPair(key, scenery);
  return night ? pair.night : pair.day;
}

/** "word: meaning" of core, split for the two columns of the key. */
export function splitLegend(legend: string): { word: string; meaning: string } {
  const at = legend.indexOf(": ");
  return at < 0 ? { word: legend, meaning: "" } : { word: legend.slice(0, at), meaning: legend.slice(at + 2) };
}


/** The source of what lies abroad where nothing was built: the references were read, not evaluated. */
export function approximateText(): string {
  return m("approximate");
}

/** The same in English, as the module loads (tests read it); the key says `approximateText()`. */
export const APPROXIMATE_TEXT = approximateText();

const DRIFT = `#${DRIFT_COLOR.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

function entry(legend: string, extra: Partial<KeyEntry> = {}): KeyEntry {
  return { ...splitLegend(legend), ...extra };
}

function notAnalysed(city: CityPackage): boolean {
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.City && city.flags[i]! & Flag.NotAnalyzed) return true;
  return false;
}

/**
 * The sections of the key: "Landscape", "Roads and bridges", "Abroad". Empty for a city without landscape and
 * without abroad. `night`: the samples have the colours of the night.
 */
export function landKey(city: CityPackage | null, night = false): KeySection[] {
  if (!city) return [];
  const sections: KeySection[] = [];
  if (hasLandscape(city)) {
    const kinds = new Set(landscapeAreas(city).map((a) => a.kind));
    const s = summarizeLandscape(city);
    const land: KeyEntry[] = [];
    if (kinds.has(Landscape.Forest)) land.push(entry(LANDSCAPE_TEXT[Landscape.Forest].legend, { swatch: "box", color: landColor("forest", night) }));
    if (kinds.has(Landscape.Water)) land.push(entry(LANDSCAPE_TEXT[Landscape.Water].legend, { swatch: "box", color: landColor("shallow", night) }));
    if (kinds.has(Landscape.Mountains)) land.push(entry(LANDSCAPE_TEXT[Landscape.Mountains].legend, { swatch: "box", color: landColor("rock", night) }));
    if (kinds.has(Landscape.Coast)) land.push(entry(LANDSCAPE_TEXT[Landscape.Coast].legend, { swatch: "box", color: landColor("sea", night) }));
    if (notAnalysed(city)) land.push({ swatch: "box", color: landColor("fog", night), word: m("fogWord"), meaning: m("fogMeaning") });
    // Last the scenery itself, so the key says which landscape these borders are drawn as and where to pick another.
    if (land.length > 0) land.push({ word: sceneryName(activeScenery()), meaning: m("sceneryMeaning", { line: sceneryLine(activeScenery()) }) });
    if (land.length > 0) sections.push({ title: m("landscape"), entries: land });

    const ways: KeyEntry[] = [];
    if (s.roads > 0) ways.push(entry(CROSSING_TEXT[Crossing.Road].legend, { swatch: "box", color: landColor("road", night), count: s.roads }));
    if (s.bridges > 0) ways.push(entry(CROSSING_TEXT[Crossing.Bridge].legend, { swatch: "box", color: landColor("deck", night), count: s.bridges }));
    if (s.ferries > 0) ways.push(entry(CROSSING_TEXT[Crossing.Ferry].legend, { swatch: "dashed", color: landColor("boatCabin", night), look: m("ferryLook"), count: s.ferries }));
    if (s.footbridges > 0) ways.push(entry(CROSSING_TEXT[Crossing.Footbridge].legend, { swatch: "box", color: landColor("wood", night), look: m("footbridgeLook"), count: s.footbridges }));
    if (s.against > 0) ways.push(entry(againstFlowText(), { swatch: "hatch", color: landColor("warn", night), look: m("againstLook"), count: s.against }));
    if (s.cycles > 0) ways.push({ swatch: "hatch", color: landColor("warnCycle", night), word: m("cycleWord"), meaning: m("cycleMeaning"), look: m("cycleLook"), count: s.cycles });
    // A missing bridge is a statement only where every crossing found its place.
    if (s.complete && kinds.has(Landscape.Water)) ways.push(entry(noBridgeText()));
    if (ways.length > 0) sections.push({ title: m("roads"), entries: ways });
  }
  if (hasAbroad(city)) {
    const a = city.abroad;
    const s = summarizeAbroad(city)!;
    const out: KeyEntry[] = [];
    if (a.harbour) out.push(entry(ABROAD_TEXT.harbour.legend, { swatch: "box", color: landColor("quay", night), count: s.packages }));
    if (s.warehouses > 0) out.push(entry(ABROAD_TEXT.warehouse.legend, { look: m("warehouseLook"), count: s.warehouses }));
    if (s.containers > 0) out.push(entry(ABROAD_TEXT.container.legend, { look: m("containerLook"), count: s.containers }));
    if (s.drifting > 0) out.push({ swatch: "box", color: DRIFT, word: m("driftWord"), meaning: m("driftMeaning"), count: s.drifting });
    if (s.countries.length > 0) out.push(entry(ABROAD_TEXT.country.legend, { swatch: "dashed", color: landColor("fogCity", night), look: m("countryLook"), count: s.countries.length }));
    const fogCities = s.projects.found + s.projects.missing + s.projects.notChecked;
    if (fogCities > 0) out.push(entry(ABROAD_TEXT.fogCity.legend, { swatch: "box", color: landColor("fog", night), look: m("fogCityLook"), count: fogCities }));
    if (s.projects.missing > 0) out.push({ word: m("ruinWord"), meaning: m("ruinMeaning"), count: s.projects.missing });
    if (s.projects.notChecked > 0) out.push({ word: m("outlineWord"), meaning: m("outlineMeaning"), count: s.projects.notChecked });
    const open = a.gates.length - s.closed;
    if (open > 0) out.push(entry(ABROAD_TEXT.gate.legend, { swatch: "box", color: landColor("pass", night), look: m("gateLook"), count: open }));
    if (s.closed > 0) out.push(entry(ABROAD_TEXT.closedGate.legend, { swatch: "box", color: landColor("barrier", night), look: m("closedLook"), count: s.closed }));
    if (s.roads > 0) out.push(entry(ABROAD_TEXT.road.legend, { swatch: "box", color: landColor("road", night), count: s.roads }));
    if (a.origin === "rule") out.push(entry(approximateText()));
    if (s.unrouted > 0 || s.omittedGates > 0 || s.omittedRoads > 0) out.push({ word: m("offMapWord"), meaning: m("offMapMeaning", { count: s.unrouted + s.omittedGates + s.omittedRoads }) });
    if (out.length > 0) sections.push({ title: m("abroad"), entries: out });
  }
  return sections;
}

/**
 * The short form for the legend line: what one wonders about first. Forest, water and bridge, and whatever is wrong
 * (against the flow, a cycle, a closed crossing); the rest stands in the key.
 */
export function landLegend(city: CityPackage | null, night = false): LegendItem[] {
  if (!city) return [];
  const items: LegendItem[] = [];
  const short = (legend: string) => legend.split(";")[0]!;
  if (hasLandscape(city)) {
    const kinds = new Set(landscapeAreas(city).map((a) => a.kind));
    const s = summarizeLandscape(city);
    if (kinds.has(Landscape.Forest)) items.push({ swatch: "box", color: landColor("forest", night), text: short(LANDSCAPE_TEXT[Landscape.Forest].legend) });
    if (kinds.has(Landscape.Water)) items.push({ swatch: "box", color: landColor("shallow", night), text: short(LANDSCAPE_TEXT[Landscape.Water].legend) });
    if (s.bridges > 0) items.push({ swatch: "box", color: landColor("deck", night), text: short(CROSSING_TEXT[Crossing.Bridge].legend) });
    else if (s.roads > 0) items.push({ swatch: "box", color: landColor("road", night), text: short(CROSSING_TEXT[Crossing.Road].legend) });
    if (s.against > 0) items.push({ swatch: "hatch", color: landColor("warn", night), text: againstFlowText().split(":")[0]! });
    if (s.cycles > 0) items.push({ swatch: "hatch", color: landColor("warnCycle", night), text: m("cycleWord") });
  }
  if (hasAbroad(city)) {
    const s = summarizeAbroad(city)!;
    if (s.packages > 0) items.push({ swatch: "box", color: landColor("quay", night), text: m("harbourLine") });
    if (s.countries.length > 0) items.push({ swatch: "box", color: landColor("fog", night), text: m("fogLine") });
    if (s.closed > 0) items.push({ swatch: "box", color: landColor("barrier", night), text: m("barrierLine", { word: ABROAD_TEXT.closedGate.word }) });
    if (city.abroad.origin === "rule") items.push({ swatch: "none", text: m("approximateLine") });
  }
  return items;
}
