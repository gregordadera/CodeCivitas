/**
 * Car parks: where the cars of the projects that depend on a city have arrived.
 *
 * Cars stand for dependencies between projects: they drive on the roads towards the city that is used and round its
 * ring road. A car that drives arrives somewhere: every city that other projects depend on has a car park, and on it
 * **one parked car for every project that depends on it**. So the car parks say at a glance which cities the rest of
 * the solution rests on, and how many projects a change there may reach. A city nobody depends on has none.
 *
 * It is the number the market is chosen by (`specialPlaces`): the market marks the one city clearly ahead, the car
 * parks give the number for every city. People in front of a building say the same one level below: how many types
 * use that type.
 *
 * So that the window and `look` judge alike, the rule lives here and reads nothing but the city package. A view puts
 * the car park on free land of its city and leaves it out where there is none (`ViewState.carParks` says which it
 * leaves out).
 */

import { Flag, NodeKind, type CityPackage } from "./city.js";
import { cityDependantSets } from "./special-places.js";

export interface CarPark {
  /** The city node the car park belongs to. */
  node: number;
  /** Projects that depend on the city: one parked car each. */
  count: number;
}

const ordinal = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The car parks of a package: every analysed city that at least one other city depends on, the most used first,
 * among equals by ID. Empty for a package that is not laid out in full.
 */
export function carParks(city: CityPackage | null | undefined): CarPark[] {
  if (!city || city.stage !== "full") return [];
  const idOf = (i: number): string => city.strings[city.idRef[i]!] ?? "";
  const out: CarPark[] = [];
  for (const [node, users] of cityDependantSets(city)) {
    if (users.size <= 0 || city.kind[node] !== NodeKind.City || city.flags[node]! & Flag.NotAnalyzed) continue;
    out.push({ node, count: users.size });
  }
  return out.sort((a, b) => b.count - a.count || ordinal(idOf(a.node), idOf(b.node)));
}

/** The cities whose projects depend on city `node` (whose cars stand on its car park), by ID. */
export function carParkUsers(city: CityPackage, node: number): number[] {
  const idOf = (i: number): string => city.strings[city.idRef[i]!] ?? "";
  return [...(cityDependantSets(city).get(node) ?? [])].sort((a, b) => ordinal(idOf(a), idOf(b)));
}

/** Words. The same for the sign, the key and `look`. */
export const CAR_PARK_TEXT = {
  word: "car park",
  many: "car parks",
  legend: "car park: one parked car for every project that depends on this one",
  meaning: "one parked car for every project that depends on this one; a project nobody depends on has none",
  look: "an asphalt lot with marked bays and a blue P, at the end of the project's free land",
} as const;

/** Why the car park is as full as it is, as a sentence without a full stop: "9 projects depend on Shop.Core". */
export function carParkReason(city: CityPackage, park: CarPark): string {
  const name = city.strings[city.labelRef[park.node]!] ?? "";
  return `${park.count.toLocaleString("en-US")} ${park.count === 1 ? "project depends" : "projects depend"} on ${name}`;
}

/** The sign under the pointer: "car park: 9 projects depend on Shop.Core". */
export function carParkSign(city: CityPackage, park: CarPark): string {
  return `${CAR_PARK_TEXT.word}: ${carParkReason(city, park)}`;
}

/** A name for a car park that holds across the wire: the ID of its city (`ViewState.carParks`). */
export function carParkId(city: CityPackage, park: CarPark): string {
  return city.strings[city.idRef[park.node]!] ?? "";
}
