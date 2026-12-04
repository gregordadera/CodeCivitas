/**
 * What `look` says about the car parks of the city (`core/src/car-parks.ts`): every city that other projects depend
 * on has one, with one parked car for every project that depends on it. The rule is that of the window, read from the
 * same package, so the agent can point at what the user sees ("the full car park in the south is the shared kernel").
 *
 * The rule says which city has a car park; the window puts it on free land of that city and leaves it out where there
 * is none (a city whose only meadow carries a special place; beside a market it takes the end the market leaves free,
 * where that is enough). A window says how many it draws and which it leaves out (`ViewState.carParks`), and `look`
 * then names those apart, so the agent never points at a car park that is not there.
 *
 * A city nobody depends on has no car park and no word here; a package without such a city has no line.
 */

import { CAR_PARK_TEXT, carParkId, carParks, type CityPackage, type ViewState } from "@codecivitas/core";

/** At most this many car parks are named with their number; the rest is counted. */
export const CAR_PARKS_NAMED = 8;

/**
 * The line of `look` about the car parks:
 *
 *   Car parks on the map (one parked car for every project that depends on the city): Shop.Core 9, Shop.Data 5, Shop.Contracts 2, and 4 more cities with 1 each. They are not types: each lies on free building land of its city.
 *
 * `drawn` is what the leading window reports. Where it leaves car parks out, a sentence follows:
 *
 *   Not on the map, its city has no free land for it: Shop.Kernel 12.
 *
 * Without `drawn` (no window, an older view) the line names the car parks of the rule, and says "by the rule" instead
 * of "on the map".
 */
export function carParkLook(city: CityPackage | null, drawn?: ViewState["carParks"]): string[] {
  const parks = carParks(city);
  if (!city || parks.length === 0) return [];
  const ids = parks.map((p) => carParkId(city, p));
  const known = drawn !== undefined && drawn.missing.every((id) => ids.includes(id));
  const left = known ? parks.filter((_, k) => drawn.missing.includes(ids[k]!)) : [];
  const shown = known ? parks.filter((_, k) => !drawn.missing.includes(ids[k]!)) : parks;
  const name = (p: (typeof parks)[number]): string => `${city.strings[city.labelRef[p.node]!] ?? ""} ${p.count.toLocaleString("en-US")}`;
  const list = (of: typeof parks): string => {
    const named = of.slice(0, CAR_PARKS_NAMED).map(name);
    const rest = of.slice(CAR_PARKS_NAMED);
    if (rest.length === 0) return named.join(", ");
    const most = rest[0]!.count;
    const least = rest[rest.length - 1]!.count;
    const each = most === least ? `${most.toLocaleString("en-US")} each` : `${least.toLocaleString("en-US")} to ${most.toLocaleString("en-US")} each`;
    return `${named.join(", ")}, and ${rest.length.toLocaleString("en-US")} more ${rest.length === 1 ? "city" : "cities"} with ${each}`;
  };
  const out: string[] = [];
  const what = `one parked car for every project that depends on the city`;
  const notTypes = "They are not types: each lies on free building land of its city.";
  // The window names a bounded number of the cities it leaves out; where it left out more, which of the others it
  // draws is not known, so they are counted and not named.
  const more = known ? Math.max(0, parks.length - drawn.drawn - left.length) : 0;
  const some = more > 0 && known && drawn.drawn > 0;
  if (some) {
    out.push(`${capital(CAR_PARK_TEXT.many)} on the map (${what}): ${drawn.drawn.toLocaleString("en-US")} of the ${parks.length.toLocaleString("en-US")} cities other projects depend on. ${notTypes}`);
  } else if (shown.length > 0 && more === 0) {
    const where = known ? "on the map" : "by the rule";
    out.push(`${capital(CAR_PARK_TEXT.many)} ${where} (${what}): ${list(shown)}. ${notTypes}`);
  }
  if (left.length > 0) {
    const why = left.length + more === 1 ? "its city has no free land for it" : "their cities have no free land for them";
    const tail = more > 0 ? `, and ${more.toLocaleString("en-US")} more` : "";
    out.push(`${out.length > 0 ? "Not on the map" : `${capital(CAR_PARK_TEXT.many)} (${what}): none on the map`}, ${why}: ${list(left)}${tail}.`);
  }
  if (out.length === 0) out.push(`${capital(CAR_PARK_TEXT.many)} (${what}): none on the map.`);
  return [out.join(" ")];
}

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
