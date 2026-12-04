/**
 * What `look` says about the special places of the city (`core/src/special-places.ts`): which city carries a sports
 * field, a circus, a market or a university, which package the lighthouse at the harbour stands for, and why. The
 * rules are those of the window, read from the same package, so the agent can point at what the user sees ("the
 * circus in the east is the demo project").
 *
 * The rules say which city may carry a place; the window draws it on the largest meadow of that city and leaves it
 * out where no meadow is large enough. A window says which places it draws (`ViewState.specialPlaces`), and `look`
 * then names the others apart, so the agent never points at a place that is not there.
 *
 * A place follows its city: where the view hides or dims that city (a lens, a filter, a focus), the place is not shown
 * either for the moment. The window says which (`ViewState.specialHidden`), and `look` names those apart too.
 *
 * Without the column `projectKind` in the package (an older layout, building land) there is nothing to say; a city
 * where no meaning holds has no special place and no line.
 */

import { SPECIAL_TEXT, specialId, specialPlaces, specialReason, type CityPackage } from "@codecivitas/core";

/**
 * The line of `look` about the special places:
 *
 *   Special places on the map: market (9 projects depend on Shop.Core, more than on any other); sports field (Shop.Benchmarks is a benchmark or load-test project); lighthouse at the harbour (6 projects use MediatR, more than any other package). They are not types: each says what its project is to the solution; the lighthouse stands for a package.
 *
 * `drawn` is what the leading window reports (`specialId` per place it draws). Where it leaves a place out, a
 * sentence follows:
 *
 *   Not on the map, its city has no meadow large enough: circus (Shop.Demo is a sample or demo project).
 *
 * Without `drawn` (no window, an older view) the line names the places of the rules. So it does where `drawn` names a
 * place the rules do not know: that window still shows another state of the city.
 *
 * `hidden` (of `drawn`) is what the view does not show right now with its city:
 *
 *   Out of sight for now, the view hides or dims its city: market (9 projects depend on Shop.Core, more than on any other).
 */
export function specialLook(city: CityPackage | null, drawn?: readonly string[], hidden?: readonly string[]): string[] {
  const places = specialPlaces(city);
  if (!city || places.length === 0) return [];
  const ids = places.map((p) => specialId(city, p));
  const known = drawn !== undefined && drawn.every((id) => ids.includes(id));
  const onMap = known ? places.filter((_, k) => drawn.includes(ids[k]!)) : places;
  const left = known ? places.filter((_, k) => !drawn.includes(ids[k]!)) : [];
  // Only what the window draws can be out of sight; a name the window draws none of is no news of this city.
  const away = new Set(known ? (hidden ?? []) : []);
  const shown = onMap.filter((p) => !away.has(specialId(city, p)));
  const unseen = onMap.filter((p) => away.has(specialId(city, p)));
  const part = (p: (typeof places)[number]) => `${SPECIAL_TEXT[p.kind].word}${p.kind === "lighthouse" ? " at the harbour" : ""} (${specialReason(city, p)})`;
  const out: string[] = [];
  if (shown.length > 0) {
    const light = shown.some((p) => p.kind === "lighthouse") ? "; the lighthouse stands for a package" : "";
    const onlyLight = shown.every((p) => p.kind === "lighthouse");
    const tail = onlyLight ? "It is not a type: the lighthouse stands for a package." : `They are not types: each says what its project is to the solution${light}.`;
    out.push(`Special places on the map: ${shown.map(part).join("; ")}. ${tail}`);
  }
  if (unseen.length > 0) {
    const why = unseen.length === 1 ? "the view hides or dims its city" : "the view hides or dims their cities";
    out.push(`${shown.length > 0 ? "Out of sight for now" : "Special places: none in sight for now"}, ${why}: ${unseen.map(part).join("; ")}.`);
  }
  if (left.length > 0) {
    const why = left.length === 1 ? "its city has no meadow large enough" : "their cities have no meadow large enough";
    out.push(`${shown.length + unseen.length > 0 ? "Not on the map" : "Special places: none on the map"}, ${why}: ${left.map(part).join("; ")}.`);
  }
  return [out.join(" ")];
}
