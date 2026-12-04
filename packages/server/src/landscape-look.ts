/**
 * What `look` says about the landscape between the cities (`core/src/landscape.ts`): which borders there are, how
 * many roads and bridges cross them, which dependencies run against the flow, and which folders have no bridge between
 * them because they do not depend on each other. The agent reads it to know what the user sees on the map and can say
 * "Billing and Media are independent" without asking for arcs.
 *
 * Without a landscape in the package (an older layout) there is nothing to say.
 */

import {
  cityCrossings,
  Crossing,
  CROSSING_TEXT,
  CrossingFlag,
  hasLandscape,
  summarizeLandscape,
  type CityPackage,
} from "@codecivitas/core";

/** At most this many names per list. */
const LISTED = 5;
const number = (n: number) => n.toLocaleString("en-US");
const count = (n: number, one: string, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;
const more = (total: number) => (total > LISTED ? ` and ${number(total - LISTED)} more` : "");

/**
 * The lines of `look` about the landscape:
 *
 *   Landscape: forest around 22 cities, water around 16 folders, mountains on three sides, coast in the south.
 *   Crossings: 8 roads, 191 bridges, 3 ferries, 3 footbridges (InternalsVisibleTo); 3 against the flow: A → B, …
 *   No bridge, so independent of each other: Billing – Media, Orders – Search (2 pairs of neighbours); Legacy has no bridge to any neighbour.
 */
export function landscapeLook(city: CityPackage | null): string[] {
  if (!hasLandscape(city)) return [];
  const label = (i: number) => city.strings[city.labelRef[i]!] ?? String(i);
  const s = summarizeLandscape(city);
  const borders: string[] = [];
  if (s.forests > 0) borders.push(`forest around ${count(s.forests, "city", "cities")}`);
  if (s.waters > 0) borders.push(`water around ${count(s.waters, "folder")}`);
  if (s.mountains) borders.push("mountains on three sides");
  if (s.coast) borders.push(`coast in the ${s.coast}`);
  const out = [`Landscape: ${borders.length > 0 ? borders.join(", ") : "none"}.`];
  if (!city.crossings) return out;

  const kinds: string[] = [];
  const kind = (n: number, k: Crossing, note = "") => {
    if (n > 0) kinds.push(`${number(n)} ${n === 1 ? CROSSING_TEXT[k].word : CROSSING_TEXT[k].many}${note}`);
  };
  kind(s.roads, Crossing.Road);
  kind(s.bridges, Crossing.Bridge);
  kind(s.ferries, Crossing.Ferry);
  kind(s.footbridges, Crossing.Footbridge, " (InternalsVisibleTo)");
  let crossings = `Crossings: ${kinds.length > 0 ? kinds.join(", ") : "none"}`;
  if (s.against > 0) {
    const against = cityCrossings(city).filter((c) => c.flags & CrossingFlag.Against);
    crossings += `; ${number(s.against)} against the flow (a project depends on one further north): ${against.slice(0, LISTED).map((c) => `${label(c.from)} → ${label(c.to)}`).join(", ")}${more(against.length)}`;
  }
  out.push(`${crossings}.`);

  // A folder without any bridge is named once; its pairs are not listed again.
  const islands = new Set(s.islands);
  const pairs = s.unbridged.filter(([a, b]) => !islands.has(a) && !islands.has(b));
  const apart: string[] = [];
  if (pairs.length > 0) apart.push(`${pairs.slice(0, LISTED).map(([a, b]) => `${label(a)} – ${label(b)}`).join(", ")}${more(pairs.length)} (${count(pairs.length, "pair")} of neighbours)`);
  if (s.islands.length > 0) apart.push(`${s.islands.slice(0, LISTED).map(label).join(", ")}${more(s.islands.length)} ${s.islands.length === 1 ? "has" : "have"} no bridge to any neighbour`);
  if (apart.length > 0) out.push(`No bridge, so independent of each other: ${apart.join("; ")}.`);
  if (!s.complete) out.push("Not every dependency between folders has a crossing here, so a missing bridge does not mean independent.");
  return out;
}
