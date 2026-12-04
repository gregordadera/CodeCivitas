/**
 * Zoning in the language of the window. Core writes the lines of the card in English (`zoningCardLines`), as `look`
 * reads them; the window says the same in German. Reasons are words of the user or the agent and stay as they are.
 */

import {
  zoningCardLines as coreZoningCardLines,
  type TypeZoning,
  type ZoneRing,
  type ZonePlace,
  type ZoningCardLine,
  type ZoningChoice,
} from "@codecivitas/core";
import { locale } from "../i18n.js";
import { english } from "./english.js";
import { formWordOfKey } from "./townscape.js";

/** Where a building stands in its district, as a German line of the card says it ("steht am Rand seines Viertels"). */
export const PLACE_WORDS_DE: Readonly<Record<ZonePlace, string>> = {
  square: "am Platz seines Viertels",
  normal: "dort, wo das Layout es hinstellt",
  edge: "am Rand seines Viertels",
};

/** The rings of a district in German: core, middle, edge. */
export const RING_WORDS_DE: Readonly<Record<ZoneRing, string>> = { core: "Kern", middle: "Mitte", edge: "Rand" };

/** The word of a ring in the window: "core" / "Kern". */
export function ringWord(ring: string): string {
  if (locale() !== "de") return english(ring);
  return RING_WORDS_DE[ring as ZoneRing] ?? ring;
}

/**
 * What the card says about the zoning of a type, as core's `zoningCardLines`: "Gebäude: Postamt, von dir gesetzt",
 * "✦ Gebäude: Zolltor, steht am Rand seines Viertels, von Claude vorgeschlagen: …". `shown` is the word of the form the
 * city shows (in the language of the window), for a choice a fact of the model overrules.
 */
export function zoningCardLines(zoning: TypeZoning, shown: string, agent: string | null): ZoningCardLine[] {
  if (locale() !== "de") return coreZoningCardLines(zoning, shown, agent).map((l) => ({ ...l, text: english(l.text) }));
  const by = (c: ZoningChoice) => (c.by === "user" ? "von dir gesetzt" : c.agent ?? agent ? `von ${c.agent ?? agent} vorgeschlagen` : "von deinem Agenten vorgeschlagen");
  const why = (c: ZoningChoice) => (c.reason ? (c.by === "user" ? ` (${c.reason})` : `: ${c.reason}`) : "");
  const line = (c: ZoningChoice, what: string, after = ""): ZoningCardLine => ({ text: `${c.by === "agent" ? "✦ " : ""}${what}, ${by(c)}${why(c)}${after}`, agent: c.by === "agent" });
  const { form, place } = zoning;
  const formWord = form ? formWordOfKey(form.value) : "";
  const overruled = form?.overruled ? `; das Modell bleibt bei „${shown}“` : "";
  const placeWord = place ? (PLACE_WORDS_DE[place.value as ZonePlace] ?? place.value) : "";
  if (form && place && form.by === place.by && form.agent === place.agent && form.reason === place.reason) return [line(form, `Gebäude: ${formWord}, steht ${placeWord}`, overruled)];
  const out: ZoningCardLine[] = [];
  if (form) out.push(line(form, `Gebäude: ${formWord}`, overruled));
  if (place) out.push(line(place, `Steht ${placeWord}`));
  return out;
}
