/**
 * What the special places say, without DOM: the sign under the pointer, the card of a click and their lines
 * in the key to the city. The rules and the English words are those of `core` (`specialPlaces`, `SPECIAL_TEXT`,
 * `specialReason`), so the window and `look` say the same; a test holds the English here against core.
 *
 * A special place is not a node of the city: it is never selected like a building. A click shows its card and
 * selects the city it stands in (the lighthouse: the cities whose projects use its package).
 */

import {
  specialPlaces,
  specialSubject,
  type CityPackage,
  type SpecialKind,
  type SpecialPlace,
} from "@codecivitas/core";
import { SPECIAL_SWATCH } from "../render/special-marks.js";
import { specialSceneOf } from "../render/special-places.js";
import { nightTone, townRgb } from "../render/town-colors.js";
import { capital, messages } from "../i18n/i18n.js";
import type { LandCard } from "./land-text.js";
import type { KeyEntry, KeySection } from "./panels.js";

const m = messages("special", {
  title: { en: "Special places", de: "Sonderorte" },
  kind: { en: "special place", de: "Sonderort" },
  notAType: { en: "not a type: it says what kind of project this city is", de: "kein Typ: Er sagt, was für ein Projekt diese Stadt ist" },
  atHarbour: { en: "not a type: it stands on a mole off the harbour, in line with the lot of the package", de: "kein Typ: Er steht auf einer Mole vor dem Hafen, in einer Linie mit dem Platz des Pakets" },

  marketWord: { en: "market", de: "Großmarkt" },
  sportsFieldWord: { en: "sports field", de: "Sportplatz" },
  universityWord: { en: "university", de: "Universität" },
  circusWord: { en: "circus", de: "Zirkus" },
  lighthouseWord: { en: "lighthouse", de: "Leuchtturm" },

  marketMeaning: { en: "the project most other projects depend on", de: "das Projekt, von dem die meisten anderen Projekte abhängen" },
  sportsFieldMeaning: { en: "a benchmark or load-test project", de: "ein Benchmark- oder Lasttest-Projekt" },
  universityMeaning: { en: "an integration-test project", de: "ein Integrationstest-Projekt" },
  circusMeaning: { en: "a sample or demo project", de: "ein Beispiel- oder Demo-Projekt" },
  lighthouseMeaning: { en: "the package most projects use", de: "das Paket, das die meisten Projekte benutzen" },

  marketLook: { en: "an open square with a low hall under an arched roof, stalls and lorries", de: "ein offener Platz mit einer flachen Halle unter einem Bogendach, Marktständen und Lastwagen" },
  sportsFieldLook: { en: "a running track around a pitch, a stand, floodlights", de: "eine Laufbahn um ein Spielfeld, eine Tribüne, Flutlicht" },
  universityLook: { en: "a campus: a lawn quadrangle and a hall with a dome", de: "ein Campus: ein Rasenviereck und ein Bau mit Kuppel" },
  circusLook: { en: "a striped round tent, caravans in a circle, flags", de: "ein gestreiftes Rundzelt, Wohnwagen im Kreis, Fahnen" },
  lighthouseLook: { en: "a red and white striped tower on the quay; its lamp is lit at night", de: "ein rot-weiß gestreifter Turm am Kai; nachts brennt sein Licht" },

  marketReason: {
    en: { one: "{count} project depends on {name}, more than on any other", other: "{count} projects depend on {name}, more than on any other" },
    de: { one: "von {name} hängt {count} Projekt ab, mehr als von jedem anderen", other: "von {name} hängen {count} Projekte ab, mehr als von jedem anderen" },
  },
  sportsFieldReason: { en: "{name} is a benchmark or load-test project", de: "{name} ist ein Benchmark- oder Lasttest-Projekt" },
  universityReason: { en: "{name} is an integration-test project", de: "{name} ist ein Integrationstest-Projekt" },
  circusReason: { en: "{name} is a sample or demo project", de: "{name} ist ein Beispiel- oder Demo-Projekt" },
  lighthouseReason: {
    en: { one: "{count} project uses {name}, more than any other package", other: "{count} projects use {name}, more than any other package" },
    de: { one: "{count} Projekt benutzt {name}, mehr als jedes andere Paket", other: "{count} Projekte benutzen {name}, mehr als jedes andere Paket" },
  },
  atSea: { en: "{word} at the harbour", de: "{word} am Hafen" },
});

/** The word of a kind: "circus", "Zirkus". */
export function specialWord(kind: SpecialKind): string {
  return m(`${kind}Word`);
}

/** Why the place is there, in the language of the window: "Shop.Demo is a sample or demo project". */
export function specialReasonL(city: CityPackage, place: SpecialPlace): string {
  const name = specialSubject(city, place);
  return place.kind === "market" || place.kind === "lighthouse" ? m(`${place.kind}Reason`, { count: place.count ?? 0, name }) : m(`${place.kind}Reason`, { name });
}

/** The sign under the pointer: "circus: Shop.Demo is a sample or demo project". */
export function specialSignL(city: CityPackage, index: number): string | null {
  const place = specialPlaces(city)[index];
  return place ? `${specialWord(place.kind)}: ${specialReasonL(city, place)}` : null;
}

/** The card of a click. `select`: the city it stands in; for the lighthouse the cities that use its package. */
export function specialCard(city: CityPackage, index: number): LandCard | null {
  const place = specialPlaces(city)[index];
  if (!place) return null;
  const lighthouse = place.kind === "lighthouse";
  const users = lighthouse ? (city.abroad?.packages[place.package ?? -1]?.users ?? []) : [place.node];
  return {
    title: capital(lighthouse ? m("atSea", { word: specialWord(place.kind) }) : specialWord(place.kind)),
    kind: m("kind"),
    lines: [specialReasonL(city, place), lighthouse ? m("atHarbour") : m("notAType")],
    select: [...users],
  };
}

/** The colour of a kind for a sample or a mark on a map, by day or graded like the buildings at night. */
export function specialColor(kind: SpecialKind, night = false): string {
  const hex = SPECIAL_SWATCH[kind];
  if (!night) return hex;
  return `#${nightTone(townRgb(hex)).map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * The section of the key: one line per kind of special place this city shows, with what it means and how to tell it.
 * Empty for a city without one. `flat`: the 2D map, where a place is a small sign in this colour and has no look.
 */
export function specialKey(city: CityPackage | null, night = false, flat = false): KeySection[] {
  if (!city) return [];
  const counts = new Map<SpecialKind, number>();
  for (const s of specialSceneOf(city).sites) counts.set(s.place.kind, (counts.get(s.place.kind) ?? 0) + 1);
  if (counts.size === 0) return [];
  const entries: KeyEntry[] = [...counts].map(([kind, count]) => ({
    swatch: "box",
    color: specialColor(kind, night),
    word: specialWord(kind),
    meaning: m(`${kind}Meaning`),
    ...(flat ? {} : { look: m(`${kind}Look`) }),
    count,
  }));
  return [{ title: m("title"), entries }];
}
