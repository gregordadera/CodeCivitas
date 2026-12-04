/**
 * What the car parks say, without DOM: the sign under the pointer, the card of a click and their line in the
 * legend and in the key to the city. The rule and the English words are those of `core` (`carParks`,
 * `CAR_PARK_TEXT`, `carParkReason`), so the window and `look` say the same; a test holds the English here against
 * core.
 *
 * A car park is not a node of the city. A click shows its card and selects the cities whose cars stand on it: the
 * projects that depend on this one.
 */

import { carParks, carParkUsers, type CityPackage } from "@codecivitas/core";
import { CAR_PARK_COLORS, type CarParkSite } from "../render/car-parks.js";
import { greensOf } from "../render/greens.js";
import { messages } from "../i18n/i18n.js";
import { moreTextDe, NOM_N } from "../i18n/core/more-de.js";
import type { LandCard } from "./land-text.js";
import type { KeyEntry, LegendItem } from "./panels.js";
import { labelOf } from "./places.js";

const m = messages("carPark", {
  word: { en: "car park", de: "Parkplatz" },
  legend: { en: "car park: one parked car for every project that depends on this one", de: "Parkplatz: ein parkendes Auto je Projekt, das von diesem abhängt" },
  meaning: {
    en: "one parked car for every project that depends on this one; a project nobody depends on has none",
    de: "ein parkendes Auto je Projekt, das von diesem abhängt; ein Projekt, von dem keines abhängt, hat keinen",
  },
  look: { en: "an asphalt lot with marked bays and a blue P, at the end of the project's free land", de: "eine Asphaltfläche mit markierten Buchten und blauem P, am Ende des freien Baulands des Projekts" },
  reason: {
    en: { one: "{count} project depends on {name}", other: "{count} projects depend on {name}" },
    de: { one: "von {name} hängt {count} Projekt ab", other: "von {name} hängen {count} Projekte ab" },
  },
  users: { en: "their cars stand here: {names}", de: "ihre Autos stehen hier: {names}" },
  more: { en: "{names} and {count} more", de: moreTextDe("{names} und {count} {weitere}", NOM_N) },
  full: {
    en: { one: "the car park is full: {count} car stands on it, the number above counts", other: "the car park is full: {count} cars stand on it, the number above counts" },
    de: { one: "der Parkplatz ist voll: {count} Auto steht darauf, es zählt die Zahl oben", other: "der Parkplatz ist voll: {count} Autos stehen darauf, es zählt die Zahl oben" },
  },
  notAType: {
    en: "not a type: it lies on free building land and gives way when types move in",
    de: "kein Typ: Er liegt auf freiem Bauland und weicht, wenn Typen einziehen",
  },
});

/** At most this many names in one line. */
const LISTED = 8;

/** The car park of city `node` as this view draws it, or undefined where it draws none. */
export function carParkSite(city: CityPackage, node: number): CarParkSite | undefined {
  return greensOf(city).carParks?.find((p) => p.node === node);
}

/** Why the car park is as full as it is, in the language of the window: "9 projects depend on Shop.Core". */
export function carParkReasonL(city: CityPackage, node: number, count: number): string {
  return m("reason", { count, name: labelOf(city, node) });
}

/** The sign under the pointer: "car park: 9 projects depend on Shop.Core". */
export function carParkSignL(city: CityPackage, node: number): string | null {
  const park = carParks(city).find((p) => p.node === node);
  return park ? `${m("word")}: ${carParkReasonL(city, node, park.count)}` : null;
}

/** The card of a click. `select`: the cities whose projects depend on this one. */
export function carParkCard(city: CityPackage, node: number): LandCard | null {
  const park = carParks(city).find((p) => p.node === node);
  if (!park) return null;
  const users = carParkUsers(city, node);
  const shown = users.slice(0, LISTED).map((i) => labelOf(city, i));
  const names = users.length > LISTED ? m("more", { names: shown.join(", "), count: users.length - LISTED }) : shown.join(", ");
  const site = carParkSite(city, node);
  const lines = [carParkReasonL(city, node, park.count), m("users", { names })];
  if (site && site.cars < park.count) lines.push(m("full", { count: site.cars }));
  lines.push(m("notAType"));
  return { title: labelOf(city, node), kind: m("word"), lines, select: users };
}

/** The colour of the asphalt of a car park for a sample or a map, and of its sign. */
export function carParkColor(part: "asphalt" | "sign", night = false): string {
  return CAR_PARK_COLORS[part][night ? "night" : "day"];
}

/** True if this view draws a car park for the city package. */
export function hasCarParks(city: CityPackage | null): boolean {
  return !!city && city.stage === "full" && (greensOf(city).carParks?.length ?? 0) > 0;
}

/** The entry of the legend line: only for a city that shows a car park. */
export function carParkLegend(city: CityPackage, night = false): LegendItem[] {
  return hasCarParks(city) ? [{ swatch: "box", color: carParkColor("sign", night), text: m("legend") }] : [];
}

/**
 * The line of the key: what a car park means and how to tell it, with the number of car parks of this city. Empty
 * for a city without one. `flat`: the 2D map, which shows the lot and its sign but no cars.
 */
export function carParkKey(city: CityPackage | null, night = false, flat = false): KeyEntry[] {
  if (!city || !hasCarParks(city)) return [];
  return [{ swatch: "box", color: carParkColor("sign", night), word: m("word"), meaning: m("meaning"), ...(flat ? {} : { look: m("look") }), count: greensOf(city).carParks!.length }];
}
