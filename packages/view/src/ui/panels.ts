/**
 * Content of the filter bar, the legend and the list, without DOM. The window shell only draws it.
 *
 * - Filter bar: says in plain words what the view shows and why ("BatchService · used by 7 · only calls"). Every
 *   restriction can be removed on its own; the plain counts cannot.
 * - Legend: one line that changes with the lens. Every colour comes with a word (colour is never the only carrier).
 *   In dark mode the samples have the colours of the night, and the night has an entry of its own: lit windows.
 * - List (key L): the same result as a table. With a relations focus the arcs, otherwise what the selection (or the
 *   land) contains.
 */

import {
  BUILDING_FORMS,
  EDGE_KINDS,
  Flag,
  hasAbroad,
  hasLandscape,
  Landscape,
  NodeKind,
  summarizeLandscape,
  type Arc,
  type CityPackage,
  type Focus,
  type KnownEdgeKind,
  type MemberRelations,
  type ResolvedScene,
  type TypeDetails,
} from "@codecivitas/core";
import { locale, localTable, messages } from "../i18n/i18n.js";
import { LANDSCAPE_TEXT_L } from "../i18n/core/landscape.js";
import { buildingForms, formWithArticle, formWord } from "../i18n/core/townscape.js";
import { arcInk } from "../render/arc-style.js";
import { drawnForm, formOf, hasNightWindows, isGuessed, storeyOf } from "../render/building-shape.js";
import { CUTAWAY_MARK_COLOR } from "../render/cutaway.js";
import { wallMaterialKey } from "../render/facade-detail.js";
import { greensOf } from "../render/greens.js";
import { FAMILY_SWATCH, familiesOf, PARK_COLORS, ParkFamily, parkMapColor } from "../render/park-kinds.js";
import { AGENT_COLOR, townColor } from "../render/town-colors.js";
import { FLOOR_COLORS } from "../app/floors.js";
import { FLOOR_VERDICT_WORDS, VERDICT_COLORS, type FloorVerdict } from "../app/unused-verdict.js";
import { relationName } from "../app/member-arcs.js";
import { floorComplexityLegend } from "../app/complexity.js";
import { relationLegend } from "../app/relations.js";
import { buildingWord, childrenOf, KIND_NAMES, labelOf, summarize } from "./places.js";
import { carParkKey, carParkLegend } from "./car-park-text.js";
import { specialKey } from "./special-text.js";
import { landKey, landLegend, splitLegend } from "./land-key.js";
import type { LensSwatch } from "./lens-key.js";
import { uncertainText } from "./uncertain.js";

const m = messages("panels", {
  // Kinds of relations, as nouns: "only calls, inheritance", "nur Aufrufe, Vererbung".
  call: { en: "calls", de: "Aufrufe" },
  inherit: { en: "inheritance", de: "Vererbung" },
  use: { en: "type use", de: "Typnutzung" },
  inject: { en: "injection", de: "Injektion" },
  event: { en: "events", de: "Ereignisse" },
  // Filter bar
  mainConnections: { en: "main connections between projects", de: "Hauptverbindungen zwischen Projekten" },
  mainConnectionsTitle: { en: "Select something to see its relations.", de: "Wähle etwas aus, um seine Beziehungen zu sehen." },
  removeSelection: { en: "Remove from the selection", de: "Aus der Auswahl nehmen" },
  floorChip: { en: "floor {member}", de: "Etage {member}" },
  floorChipTitle: {
    en: "The arcs start at this member. Click another floor, or scroll the code, to choose another one.",
    de: "Die Bögen beginnen an diesem Member. Klick auf eine andere Etage oder scroll im Code, um einen anderen zu wählen.",
  },
  // Every number says what it counts: types and relations of the model, or arcs as drawn.
  usedByTypes: { en: { one: "used by {count} type", other: "used by {count} types" }, de: { one: "benutzt von {count} Typ", other: "benutzt von {count} Typen" } },
  usedByTests: { en: { one: "(+{count} type in tests)", other: "(+{count} types in tests)" }, de: { one: "(+{count} Typ in Tests)", other: "(+{count} Typen in Tests)" } },
  relationsOut: { en: { one: "{count} relation out", other: "{count} relations out" }, de: { one: "{count} Beziehung hinaus", other: "{count} Beziehungen hinaus" } },
  arcsIn: { en: { one: "{count} arc in", other: "{count} arcs in" }, de: { one: "{count} Bogen herein", other: "{count} Bögen herein" } },
  arcsOut: { en: { one: "{count} arc out", other: "{count} arcs out" }, de: { one: "{count} Bogen hinaus", other: "{count} Bögen hinaus" } },
  countingArcs: { en: "counting …", de: "zählt …" },
  totalsTitle: {
    en: "Counted as on the card: the different types that use it, and its relations to others (one per type and kind). Drawn now: {incoming} in, {outgoing} out.",
    de: "Gezählt wie auf der Karte: die verschiedenen Typen, die es benutzen, und seine Beziehungen zu anderen (eine je Typ und Art). Gezeichnet sind {incoming} herein, {outgoing} hinaus.",
  },
  arcsTitle: { en: "The arcs as drawn, towards the selection and away from it. An arc to a grouped end stands for several types.", de: "Die gezeichneten Bögen, zur Auswahl hin und von ihr weg. Ein Bogen zu einem gebündelten Ende steht für mehrere Typen." },
  onlyIn: { en: "only what uses it ({count})", de: "nur, wer es benutzt ({count})" },
  onlyOut: { en: "only what it uses ({count})", de: "nur, was es benutzt ({count})" },
  bothDirections: { en: "Show both directions", de: "Beide Richtungen zeigen" },
  depth: { en: "up to {depth} steps away", de: "bis zu {depth} Schritte entfernt" },
  directOnly: { en: "Only direct relations", de: "Nur direkte Beziehungen" },
  onlyKinds: { en: "only {kinds}", de: "nur {kinds}" },
  allKinds: { en: "All kinds of relations", de: "Alle Arten von Beziehungen" },
  isolated: { en: "everything else hidden", de: "alles andere ausgeblendet" },
  dimRest: { en: "Show the rest dimmed", de: "Den Rest gedämpft zeigen" },
  groupedCity: { en: "far ends grouped by project", de: "ferne Enden nach Projekt gebündelt" },
  groupedNamespace: { en: "far ends grouped by namespace", de: "ferne Enden nach Namespace gebündelt" },
  groupedTitle: { en: "Click a grouped end in the city to open it", de: "Klick in der Stadt auf ein gebündeltes Ende, um es zu öffnen" },
  // The arcs are capped, the counts are not; without the counts of all the
  // short form, which says only what is drawn.
  truncatedShort: { en: "only the nearest and strongest shown", de: "nur die nächsten und stärksten gezeigt" },
  truncated: { en: "Shown: the nearest and strongest relations; the counts are all of them.", de: "Gezeigt: die nächsten und stärksten Beziehungen; die Zahlen umfassen alle." },
  truncatedTitle: { en: "There are more relations than the view draws", de: "Es gibt mehr Beziehungen, als die Ansicht zeichnet" },
  // Floors of an opened building
  floorPublic: { en: "floor: public member", de: "Etage: öffentlicher Member" },
  notPublic: { en: "not public", de: "nicht öffentlich" },
  floorVerdict: { en: "floor: {word}", de: "Etage: {word}" },
  used: { en: "used", de: "benutzt" },
  allUsed: { en: "floors: all members used", de: "Etagen: alle Member benutzt" },
  chosenFloor: { en: "chosen floor", de: "gewählte Etage" },
  whatItUses: { en: "what it uses", de: "was es benutzt" },
  whatUsesIt: { en: "what uses it", de: "wer es benutzt" },
  both: { en: "both", de: "beides" },
  floorWithRelations: { en: "floor with relations", de: "Etage mit Beziehungen" },
  none: { en: "none", de: "keine" },
  relationsUnknown: { en: "floors: relations of members unknown", de: "Etagen: Beziehungen der Member unbekannt" },
  beingRead: { en: "being read", de: "wird gelesen" },
  otherFile: { en: "pale floors: other file", de: "blasse Etagen: andere Datei" },
  // Legend line
  colourProject: { en: "colour: project", de: "Farbe: Projekt" },
  heightLines: { en: "height: lines of code", de: "Höhe: Codezeilen" },
  shadeLines: { en: "lighter: more lines of code", de: "heller: mehr Codezeilen" },
  footprint: { en: "footprint: members", de: "Grundfläche: Member" },
  mainConnectionsShort: { en: "main connections", de: "Hauptverbindungen" },
  notAnalysed: { en: "not analysed", de: "nicht analysiert" },
  uncertain: { en: "uncertain", de: "unsicher" },
  thicker: { en: "thicker: more places in the code", de: "dicker: mehr Stellen im Code" },
  selectToSee: { en: "select something to see its relations", de: "wähle etwas aus, um seine Beziehungen zu sehen" },
  // Very many arcs on the 2D map: the leading ones in full, the others fine lines (`RendererStats.arcs`).
  fineArcsLine: {
    en: { one: "{count} more arc as a fine line", other: "{count} more arcs as fine lines" },
    de: { one: "{count} weiterer Bogen als feine Linie", other: "{count} weitere Bögen als feine Linien" },
  },
  fineArcs: {
    en: {
      one: "The {full} strongest arcs are drawn in full (most places in the code first, then nearest to the selection); {count} more is a fine line.",
      other: "The {full} strongest arcs are drawn in full (most places in the code first, then nearest to the selection); {count} more are fine lines.",
    },
    de: {
      one: "Die {full} stärksten Bögen sind voll gezeichnet (zuerst die mit den meisten Stellen im Code, dann die nächsten an der Auswahl); {count} weiterer ist eine feine Linie.",
      other: "Die {full} stärksten Bögen sind voll gezeichnet (zuerst die mit den meisten Stellen im Code, dann die nächsten an der Auswahl); {count} weitere sind feine Linien.",
    },
  },
  perStorey: { en: "one row per storey", de: "eine Reihe pro Stockwerk" },
  perLines: { en: { one: "one row per {count} line", other: "one row per {count} lines" }, de: { one: "eine Reihe pro {count} Zeile", other: "eine Reihe pro {count} Zeilen" } },
  perStoreyCode: { en: "one row per storey of code", de: "eine Reihe pro Stockwerk" },
  perLinesCode: {
    en: { one: "one row per {count} line of code", other: "one row per {count} lines of code" },
    de: { one: "eine Reihe pro {count} Zeile Code", other: "eine Reihe pro {count} Zeilen Code" },
  },
  park: { en: "park: free building land", de: "Park: freies Bauland" },
  windowsLine: { en: "windows: {rows}", de: "Fenster: {rows}" },
  doorPublic: { en: "door: public", de: "Tür: öffentlich" },
  people: { en: "people: how much other code uses it", de: "Menschen: wie viel anderer Code es benutzt" },
  cars: { en: "cars: dependencies between projects", de: "Autos: Abhängigkeiten zwischen Projekten" },
  gravel: { en: "gravel: removed type", de: "Kies: entfernter Typ" },
  nightWindows: { en: "lit windows: referenced by other types", de: "helle Fenster: andere Typen verweisen darauf" },
  drawnAs: { en: "drawn as {form} for now", de: "vorerst als {form} gezeichnet" },
  // Key to the city
  paleWord: { en: "pale details", de: "blasse Details" },
  paleMeaning: {
    en: "the kind of building is a guess: from the name or the project, or a suggestion of your agent",
    de: "die Gebäudeart ist geschätzt: aus dem Namen oder dem Projekt, oder ein Vorschlag deines Agenten",
  },
  landmarkWord: { en: "gold band, lantern, square", de: "goldenes Band, Laterne, Platz" },
  landmarkMeaning: { en: "landmark: one of the most used types", de: "Wahrzeichen: einer der meistbenutzten Typen" },
  spireWord: { en: "spire", de: "Turmspitze" },
  spireMeaning: {
    en: "more lines than the height shows, which is capped; the spire grows a step with every doubling, and from afar the tallest are drawn longer and lighter",
    de: "mehr Zeilen, als die gedeckelte Höhe zeigt; die Spitze wächst mit jeder Verdopplung ein Stück, aus der Ferne sind die höchsten länger und heller gezeichnet",
  },
  generatedWord: { en: "panel grid on the walls", de: "Plattenraster an den Wänden" },
  generatedMeaning: {
    en: "generated code: written by a tool, not by hand (not a gravel lot: that is a removed type)",
    de: "generierter Code: von einem Werkzeug geschrieben, nicht von Hand (keine Kiesfläche: die steht für einen entfernten Typ)",
  },
  windowsWord: { en: "windows", de: "Fenster" },
  litWord: { en: "lit windows (at night)", de: "helle Fenster (nachts)" },
  litMeaning: { en: "at least one other type refers to this type", de: "mindestens ein anderer Typ verweist auf diesen Typ" },
  darkWord: { en: "dark windows (at night)", de: "dunkle Fenster (nachts)" },
  darkMeaning: {
    en: "no other type refers to it: an entry point, a test, or code nobody uses",
    de: "kein anderer Typ verweist darauf: ein Einstiegspunkt, ein Test oder Code, den niemand benutzt",
  },
  doorWord: { en: "door or open gate at the front", de: "Tür oder offenes Tor vorne" },
  doorMeaning: { en: "public type; up to three doors for many public members", de: "öffentlicher Typ; bis zu drei Türen bei vielen öffentlichen Membern" },
  noDoorWord: { en: "no door at the front", de: "keine Tür vorne" },
  parkWord: { en: "park, meadow", de: "Park, Wiese" },
  parkMeaning: { en: "free building land: new types move in here", de: "freies Bauland: hier ziehen neue Typen ein" },
  // Kinds of parks: what a park says about its district.
  playgroundWord: { en: "playground", de: "Spielplatz" },
  playgroundMeaning: { en: "district of mostly data types (houses)", de: "Viertel aus überwiegend Datentypen (Wohnhäuser)" },
  schoolyardWord: { en: "schoolyard", de: "Schulhof" },
  schoolyardMeaning: { en: "district of a test project", de: "Viertel eines Testprojekts" },
  allotmentsWord: { en: "allotments", de: "Kleingärten" },
  allotmentsMeaning: { en: "district of mostly tools (sheds)", de: "Viertel aus überwiegend Werkzeugen (Schuppen)" },
  gardenWord: { en: "formal garden", de: "Rathausgarten" },
  gardenMeaning: {
    en: "district of mostly types that take requests or call foreign systems (town halls, customs gates)",
    de: "Viertel aus überwiegend Typen, die Anfragen annehmen oder fremde Systeme rufen (Rathäuser, Zolltore)",
  },
  fountainWord: { en: "fountain square", de: "Brunnenplatz" },
  fountainMeaning: { en: "the free middle of a district of tall buildings", de: "die freie Mitte eines Viertels mit vielen Hochhäusern" },
  worksWord: { en: "green with poplars", de: "Werksgrün mit Pappeln" },
  worksMeaning: {
    en: "district of mostly types that do the work, store data or supply (factories, warehouses, power plants)",
    de: "Viertel aus überwiegend Typen, die arbeiten, Daten speichern oder versorgen (Fabriken, Lager, Kraftwerke)",
  },
  cityParkWord: { en: "city park with a pond", de: "Stadtpark mit Teich" },
  cityParkMeaning: { en: "the largest free building land of a project", de: "das größte freie Bauland eines Projekts" },
  neutralParkWord: { en: "park (no meaning)", de: "Park (ohne Bedeutung)" },
  neutralParkMeaning: {
    en: "rose garden, kickabout or a single tree: no kind of building prevails in the district, or the land is narrow",
    de: "Rosengarten, Bolzplatz oder ein einzelner Baum: im Viertel überwiegt keine Gebäudeart, oder die Fläche ist schmal",
  },
  gravelWord: { en: "gravel", de: "Kies" },
  gravelMeaning: { en: "a type was removed here", de: "hier wurde ein Typ entfernt" },
  streetWord: { en: "street", de: "Straße" },
  streetMeaning: { en: "border between namespaces and projects", de: "Grenze zwischen Namespaces und Projekten" },
  waterMeaning: { en: "border of a solution folder", de: "Grenze eines Solution-Ordners" },
  fenceWord: { en: "fence", de: "Zaun" },
  fenceMeaning: { en: "test project", de: "Testprojekt" },
  hatchedWord: { en: "hatched", de: "schraffiert" },
  hatchedMeaning: { en: "project that could not be analysed", de: "Projekt, das sich nicht analysieren ließ" },
  peopleWord: { en: "people", de: "Menschen" },
  peopleMeaning: { en: "how much other code uses the type; some stand at the door, the others stroll along the front; nobody: no other type uses it", de: "wie viel anderer Code den Typ benutzt; einige stehen an der Tür, die anderen gehen vor dem Gebäude auf und ab; niemand: kein anderer Typ benutzt ihn" },
  carsWord: { en: "cars", de: "Autos" },
  carsMeaning: {
    en: "dependencies between two projects: a few circle the ring road of both, and on the road between them they drive in small groups towards the project that is used, the more the stronger the dependency; how many projects depend on one is counted on its car park",
    de: "Abhängigkeiten zwischen zwei Projekten: einige kreisen auf der Ringstraße beider, und auf der Straße dazwischen fahren sie in kleinen Gruppen zu dem Projekt, das benutzt wird, je stärker die Abhängigkeit, desto mehr; wie viele Projekte von einem abhängen, zählt sein Parkplatz",
  },
  jamWord: { en: "cars in a queue", de: "Autos im Stau" },
  jamMeaning: {
    en: "the traffic stands where a dependency is wrong: on a road against the flow of the layers or inside a cycle, and before a closed border crossing",
    de: "der Verkehr steht, wo eine Abhängigkeit nicht stimmt: auf einer Straße gegen die Richtung der Schichten oder in einem Zyklus, und vor einem geschlossenen Grenzübergang",
  },
  treesWord: { en: "trees", de: "Bäume" },
  treesMeaning: { en: "stand on free building land and along the edge of a project", de: "stehen auf freiem Bauland und am Rand eines Projekts" },
  buildings: { en: "Buildings", de: "Gebäude" },
  windowsDoors: { en: "Windows and doors", de: "Fenster und Türen" },
  onTheMap: { en: "On the map", de: "Auf der Karte" },
  shadeWord: { en: "brightness", de: "Helligkeit" },
  shadeMeaning: { en: "lines of code: what stands tall in the city is lighter on the map", de: "Codezeilen: was in der Stadt hoch steht, ist auf der Karte heller" },
  notOnMapWord: { en: "not on the map", de: "nicht auf der Karte" },
  notOnMapMeaning: {
    en: "height, shapes, windows, doors, people and cars: the 3D city shows them",
    de: "Höhe, Bauformen, Fenster, Türen, Menschen und Autos: die 3D-Stadt zeigt sie",
  },
  ground: { en: "Ground", de: "Boden" },
  life: { en: "Life", de: "Leben" },
  beyond: { en: "Beyond the land", de: "Land hinter dem Land" },
  airportWord: { en: "airport", de: "Flughafen" },
  airportMeaning: {
    en: "where agents land: an aircraft at a gate is an agent that is connected, with its name",
    de: "wo Agenten landen: ein Flugzeug am Gate ist ein verbundener Agent, mit seinem Namen",
  },
  // A host without agents (the static demo, an exported city: `Bridge.limits`): the gates stay empty, and nothing ever works there.
  airportMeaningNoAgents: {
    en: "where agents land when they work on the solution, each aircraft at a gate with its name; no agent can connect to this page, so the gates stay empty",
    de: "wo Agenten landen, wenn sie an der Solution arbeiten, jedes Flugzeug am Gate mit seinem Namen; mit dieser Seite kann sich kein Agent verbinden, darum bleiben die Gates leer",
  },
  towerWord: { en: "light at the tower and around an aircraft", de: "Licht am Tower und um ein Flugzeug" },
  towerMeaning: {
    en: "the agent is working: it showed something a moment ago, or one of its tool calls runs",
    de: "der Agent arbeitet: Er hat eben etwas gezeigt, oder einer seiner Werkzeugaufrufe läuft",
  },
  smallAircraftWord: { en: "small aircraft across the runway", de: "kleines Flugzeug jenseits der Startbahn" },
  smallAircraftMeaning: {
    en: "a small aircraft lands when an agent begins to call tools and takes off when those calls have ended: the busier the agents, the denser the traffic",
    de: "ein kleines Flugzeug landet, wenn ein Agent beginnt, Werkzeuge aufzurufen, und startet, wenn diese Aufrufe beendet sind: je mehr die Agenten arbeiten, desto dichter der Verkehr",
  },
  smallAircraftMeaningStill: {
    en: "a small aircraft stands here while an agent calls tools, lit while a call runs; with motion on it lands and takes off",
    de: "ein kleines Flugzeug steht hier, solange ein Agent Werkzeuge aufruft, beleuchtet, solange ein Aufruf läuft; mit Bewegung landet und startet es",
  },
  // List
  usesSelection: { en: "uses the selection", de: "benutzt die Auswahl" },
  usedBySelection: { en: "used by the selection", de: "von der Auswahl benutzt" },
  relationsOf: { en: { one: "{count} relation of {names}", other: "{count} relations of {names}" }, de: { one: "{count} Beziehung von {names}", other: "{count} Beziehungen von {names}" } },
  relationsOfMore: {
    en: { one: "{count} relation of {names} ({more} more not listed)", other: "{count} relations of {names} ({more} more not listed)" },
    de: { one: "{count} Beziehung von {names} ({more} weitere nicht aufgeführt)", other: "{count} Beziehungen von {names} ({more} weitere nicht aufgeführt)" },
  },
  usesMember: { en: "uses the member", de: "benutzt den Member" },
  usedByMember: { en: "used by the member", de: "vom Member benutzt" },
  colName: { en: "Name", de: "Name" },
  colDirection: { en: "Direction", de: "Richtung" },
  colKind: { en: "Kind", de: "Art" },
  colPlaces: { en: "Places", de: "Stellen" },
  colSteps: { en: "Steps", de: "Schritte" },
  colVia: { en: "Via", de: "Über" },
  colMember: { en: "Member", de: "Member" },
  colBuilding: { en: "Building", de: "Gebäude" },
  colHeight: { en: "Height", de: "Höhe" },
  colTypes: { en: "Types", de: "Typen" },
  theSolution: { en: "The solution", de: "Die Solution" },
  parts: { en: { one: "{place}: {count} part", other: "{place}: {count} parts" }, de: { one: "{place}: {count} Teil", other: "{place}: {count} Teile" } },
  // Question for the agent, in the language of the window
  ask: { en: "In CodeCivitas I selected the {kind} {name}. ", de: "In CodeCivitas habe ich {kind} {name} ausgewählt. " },
  askWhere: { en: "In CodeCivitas I selected the {kind} {name} ({where}). ", de: "In CodeCivitas habe ich {kind} {name} ({where}) ausgewählt. " },
});

/** German kinds of places with their article in the accusative, for the question to the agent. */
const ACCUSATIVE_DE: Readonly<Record<string, string>> = {
  Typ: "den Typ",
  Projekt: "das Projekt",
  Namespace: "den Namespace",
  Solution: "die Solution",
  "Solution-Ordner": "den Solution-Ordner",
};

/** What the relations lens shows now; `ViewApp.relationsInfo`. */
export interface RelationsInfo {
  mode: string;
  collapse: string;
  truncated: boolean;
  shown: number;
  pending: boolean;
  incoming: number;
  outgoing: number;
  /** Name of the member whose relations the arcs show, starting at its floor ("InvoiceService.Issue"). */
  member?: string | null;
  /**
   * All relations of the one selected building, as its card counts them (`relationTotals`): the filter bar counts these
   * instead of the arcs drawn (always, so it never disagrees with the card).
   */
  totals?: RelationTotals;
}

/**
 * All relations of a building from its details: the distinct types that use it (those in test projects apart, its own
 * nested types not, as the card counts them) and its relations out. Without `dependents` (an older server) nothing:
 * the relations in are not a count of types.
 */
export interface RelationTotals {
  types: number;
  tests: number;
  outgoing: number;
}

export function relationTotals(counts: TypeDetails["counts"]): RelationTotals | undefined {
  const d = counts.dependents;
  if (!d) return undefined;
  // Its own nested types use it from inside: the card names them apart (`usedByText`), so they are not counted here.
  return { types: Math.max(0, d.types - (d.nested?.types ?? 0)), tests: Math.max(0, d.tests - (d.nested?.tests ?? 0)), outgoing: counts.outgoing };
}

// ---------------------------------------------------------------------------------------------------------
// Filter bar

/** What removing a chip changes: the selection or the focus settings. */
export type ChipRemoval = { select: string[] } | { focus: Focus };

export interface FilterChip {
  text: string;
  title?: string;
  /** Missing: the chip only informs. */
  remove?: ChipRemoval;
}

/** Kinds of relations in the words of the filter bar. */
export const KIND_WORDS: Record<KnownEdgeKind, string> = localTable(() => ({ call: m("call"), inherit: m("inherit"), use: m("use"), inject: m("inject"), event: m("event") }));

/** Chips of the filter bar; empty = the bar is hidden (no lens question asked). */
export function filterChips(scene: ResolvedScene, info: RelationsInfo, label: (id: string) => string): FilterChip[] {
  if (scene.lens !== "relations") return [];
  const chips: FilterChip[] = [];
  if (scene.select.length === 0 && !info.member) {
    chips.push({ text: m("mainConnections"), title: m("mainConnectionsTitle") });
    return chips;
  }
  for (const id of scene.select) {
    chips.push({ text: label(id), title: m("removeSelection"), remove: { select: scene.select.filter((s) => s !== id) } });
  }
  // The arcs belong to one member of the opened building, not to the whole type.
  if (info.member) chips.push({ text: m("floorChip", { member: info.member }), title: m("floorChipTitle") });
  const focus = scene.focus;
  if (!focus) return chips;
  // The counts of the card where they say the same as what is asked (one building, one step, all kinds of relations);
  // else the arcs drawn, named as arcs.
  const narrowedKinds = !!focus.kinds && focus.kinds.length > 0 && focus.kinds.length < EDGE_KINDS.length;
  const all = info.totals && focus.depth === 1 && !narrowedKinds && !info.member ? info.totals : null;
  const used = all ? [m("usedByTypes", { count: all.types }), ...(all.tests > 0 ? [m("usedByTests", { count: all.tests })] : [])].join(" ") : m("arcsIn", { count: info.incoming });
  const uses = all ? m("relationsOut", { count: all.outgoing }) : m("arcsOut", { count: info.outgoing });
  const title = all ? m("totalsTitle", { incoming: info.incoming, outgoing: info.outgoing }) : m("arcsTitle");
  // While the arcs are on their way their number is not known: no "0".
  const counting = !all && info.pending && info.incoming === 0 && info.outgoing === 0;
  if (focus.direction === "both") chips.push({ text: counting ? m("countingArcs") : `${used} · ${uses}`, title });
  else {
    const count = focus.direction === "in" ? used : uses;
    const what = counting ? m("countingArcs") : count;
    chips.push({ text: focus.direction === "in" ? m("onlyIn", { count: what }) : m("onlyOut", { count: what }), title: m("bothDirections"), remove: { focus: { ...focus, direction: "both" } } });
  }
  if (focus.depth > 1) chips.push({ text: m("depth", { depth: focus.depth }), title: m("directOnly"), remove: { focus: { ...focus, depth: 1 } } });
  if (focus.kinds && focus.kinds.length > 0 && focus.kinds.length < EDGE_KINDS.length) {
    const { kinds: _drop, ...rest } = focus;
    chips.push({ text: m("onlyKinds", { kinds: focus.kinds.map((k) => KIND_WORDS[k]).join(", ") }), title: m("allKinds"), remove: { focus: rest } });
  }
  if (focus.rest === "isolate") chips.push({ text: m("isolated"), title: m("dimRest"), remove: { focus: { ...focus, rest: "dim" } } });
  if (info.mode === "focus" && info.collapse !== "building") {
    chips.push({ text: info.collapse === "city" ? m("groupedCity") : m("groupedNamespace"), title: m("groupedTitle") });
  }
  // The sentence says the counts are all of them only where they are.
  if (info.truncated) chips.push({ text: all ? m("truncated") : m("truncatedShort"), title: m("truncatedTitle") });
  return chips;
}

// ---------------------------------------------------------------------------------------------------------
// Legend

export interface LegendItem {
  /**
   * How the sample looks: a filled box, a hatched box, a line, a dashed line, an outline, a solid frame, a small
   * scaffold (tubes in a lattice: under construction).
   */
  swatch: "box" | "hatch" | "line" | "dashed" | "outline" | "frame" | "scaffold" | "none" | LensSwatch;
  color?: string;
  text: string;
  /**
   * A shorter form for the legend line under the city, where room is short (the five kinds of the lens Changes);
   * `text` is then its tooltip and stands in the full legend. Without it the line shows `text`.
   */
  line?: string;
}

/** What the legend needs to know about an opened building (`ViewApp.floors`). */
export interface FloorsInfo {
  lens: "visibility" | "relations" | "unused" | "complexity" | "changes" | "fact";
  /** Floors from the lens data: kinds of methods, entrances, diagnostics, the refactor list. */
  factItems?: readonly LegendItem[];
  /** Lens Changes: the lines for new, changed and unchanged floors and the members that went (`floorChangesLegend`). */
  changeItems?: readonly LegendItem[];
  /** Lens Complexity: some floors carry no complexity (grey, hatched). */
  complexityUnknown?: boolean;
  /** Lens Complexity: some floors have no code paths (fields, events). */
  complexityNone?: boolean;
  /** Lens Unused: the marks that occur on the floors of this building. */
  marks?: readonly FloorVerdict[];
  /** The arcs start at a floor. */
  arcs: boolean;
  /** Floors of other files of a partial type are on screen, subdued. */
  partial: boolean;
  /** The model says which members have relations. */
  counts: boolean;
}

/** The floors of an opened building: what their colours mean in this lens. */
export function floorLegend(floors: FloorsInfo): LegendItem[] {
  const items: LegendItem[] = [];
  if (floors.lens === "visibility") {
    items.push({ swatch: "box", color: FLOOR_COLORS.public, text: m("floorPublic") }, { swatch: "box", color: FLOOR_COLORS.internal, text: m("notPublic") });
  } else if (floors.lens === "changes") {
    items.push(...(floors.changeItems ?? []));
  } else if (floors.lens === "fact") {
    items.push(...(floors.factItems ?? []));
  } else if (floors.lens === "complexity") {
    items.push(...floorComplexityLegend(floors.complexityUnknown ?? false, floors.complexityNone ?? false));
  } else if (floors.lens === "unused") {
    // Only the marks this building shows; a doubt is lighter and hatched.
    for (const mark of floors.marks ?? []) items.push({ swatch: mark === "possible" ? "hatch" : "box", color: VERDICT_COLORS[mark], text: m("floorVerdict", { word: FLOOR_VERDICT_WORDS[mark] }) });
    items.push({ swatch: "box", color: FLOOR_COLORS.idle, text: floors.marks && floors.marks.length > 0 ? m("used") : m("allUsed") });
  } else {
    // With a chosen floor the warm and cool colours mean the same on floors and on buildings: one entry each.
    if (floors.arcs) {
      items.push(
        { swatch: "box", color: FLOOR_COLORS.chosen, text: m("chosenFloor") },
        { swatch: "box", color: FLOOR_COLORS.dependency, text: m("whatItUses") },
        { swatch: "box", color: FLOOR_COLORS.dependent, text: m("whatUsesIt") },
        { swatch: "box", color: FLOOR_COLORS.mutual, text: m("both") },
      );
    }
    if (floors.counts) items.push({ swatch: "box", color: FLOOR_COLORS.active, text: m("floorWithRelations") }, { swatch: "box", color: FLOOR_COLORS.idle, text: m("none") });
    else items.push({ swatch: "box", color: FLOOR_COLORS.plain, text: m("relationsUnknown") });
  }
  items.push({ swatch: "frame", color: CUTAWAY_MARK_COLOR, text: m("beingRead") });
  if (floors.partial) items.push({ swatch: "none", text: m("otherFile") });
  return items;
}

/**
 * The legend for the lens and mode on screen. `kinds`: the kinds of the arcs on screen, so the line names only what
 * can be seen; all kinds if not given. `floors`: an opened building is on screen, its floors come first. `night`:
 * dark mode; without a lens the city is shown at night. `landscape`: the renderer draws forest, water, bridges and
 * the land abroad; the line then names the most important of them, after the city (`landLegend`). `flat`: the 2D map
 * draws the city; it has no height, windows, doors, people or cars, so the line names brightness instead.
 */
export function legendItems(lens: string, mode: string, city: CityPackage | null, kinds?: ReadonlySet<string>, floors?: FloorsInfo | null, night = false, landscape = false, flat = false): LegendItem[] {
  const items: LegendItem[] = floors ? floorLegend(floors) : [];
  const kindItems = () =>
    relationLegend()
      .arcs.filter((a) => !kinds || kinds.has(a.kind))
      .map((a): LegendItem => ({ swatch: "line", color: a.color, text: a.label }));
  if (lens !== "relations") {
    items.push({ swatch: "none", text: m("colourProject") }, { swatch: "none", text: m(flat ? "shadeLines" : "heightLines") }, { swatch: "none", text: m("footprint") });
    if (mode === "overview") items.push({ swatch: "line", color: arcInk(night), text: m("mainConnectionsShort") });
    if (city && hasNotAnalysed(city)) items.push({ swatch: "outline", text: m("notAnalysed") });
    if (city) items.push(...townItems(city, night, flat));
    if (landscape) items.push(...landLegend(city, night));
    return items;
  }
  if (mode === "focus") {
    if (!floors?.arcs) for (const n of relationLegend().nodes) items.push({ swatch: "box", color: n.color, text: n.label });
    items.push(...kindItems());
    items.push({ swatch: "dashed", color: "#9aa7b4", text: m("uncertain") }, { swatch: "none", text: m("thicker") });
    return items;
  }
  items.push(...kindItems(), { swatch: "none", text: m("thicker") });
  if (mode === "network") items.push({ swatch: "none", text: m("selectToSee") });
  return items;
}

/**
 * The entry of the legend when there are more arcs than the map draws in full (`RendererStats.arcs`): the line says
 * "1,800 more arcs as fine lines", the whole legend and the tooltip say which ones are drawn in full. Nothing while
 * every arc is drawn in full, and for a renderer that does not say.
 */
export function fineArcsLegend(arcs: { shown: number; fine: number } | undefined, night = false): LegendItem[] {
  if (!arcs || !(arcs.fine > 0)) return [];
  return [{ swatch: "line", color: arcInk(night), text: m("fineArcs", { count: arcs.fine, full: Math.max(0, arcs.shown - arcs.fine) }), line: m("fineArcsLine", { count: arcs.fine }) }];
}

/**
 * "one row per 15 lines", or without a number if the package does not carry the scale. `code`: the longer form of
 * the key, "one row per 15 lines of code".
 */
function windowsText(city: CityPackage, code = false): string {
  const lines = storeyOf(city.metresPerLine).lines;
  if (lines === null) return code ? m("perStoreyCode") : m("perStorey");
  return m(code ? "perLinesCode" : "perLines", { count: lines });
}

/**
 * What the townscape means, as far as this city shows it: the short form for the legend line. Only
 * a city with buildings has any of it. The longer form with every kind of building is `cityKey`.
 */
function townItems(city: CityPackage, night: boolean, flat = false): LegendItem[] {
  if (city.stage !== "full") return [];
  const items: LegendItem[] = [];
  // The map shows parks and gravel; windows, doors, people and cars only the city.
  if (flat) {
    items.push({ swatch: "box", color: townColor("park", night), text: m("park") });
    items.push(...carParkLegend(city, night));
    if (city.brownfields && city.brownfields.length > 0) items.push({ swatch: "box", color: townColor("gravel", night), text: m("gravel") });
    return items;
  }
  // What only the night shows comes first: the line is short, and this is what one wonders about in the dark.
  if (night && hasNightWindows(city)) items.push({ swatch: "box", color: townColor("windowLit", true), text: nightWindowsText() });
  items.push(
    { swatch: "box", color: townColor("park", night), text: m("park") },
    { swatch: "none", text: m("windowsLine", { rows: windowsText(city) }) },
    { swatch: "none", text: m("doorPublic") },
  );
  if (city.fanIn) items.push({ swatch: "none", text: m("people") });
  if (city.links && city.links.length > 0) items.push({ swatch: "none", text: m("cars") });
  items.push(...carParkLegend(city, night));
  if (city.brownfields && city.brownfields.length > 0) items.push({ swatch: "box", color: townColor("gravel", night), text: m("gravel") });
  return items;
}

/** The entry of the night in the legend: a fact of the model, on or off. English; see `nightWindowsText`. */
export const NIGHT_WINDOWS_TEXT = "lit windows: referenced by other types";

/** The entry of the night in the language of the window. */
export function nightWindowsText(): string {
  return m("nightWindows");
}

/**
 * How to tell a kind of building apart, as the city draws it now: its own look, or "drawn as an office for now"
 * for a form the renderer has no building for (`drawnForm`). Every form of core has one today; the sentence is
 * left for a form that a newer layout adds.
 */
export function lookOfForm(form: number, look: string): string {
  const drawn = drawnForm(form);
  if (drawn === form) return look;
  return m("drawnAs", { form: locale() === "de" ? formWord(drawn) : formWithArticle(drawn) });
}

/** One line of the city key: what is seen, and what it means in the code. */
export interface KeyEntry {
  swatch?: LegendItem["swatch"];
  color?: string;
  word: string;
  meaning: string;
  /** How to tell it apart, for the kinds of buildings. */
  look?: string;
  /** How many there are in this city, for the kinds of buildings. */
  count?: number;
}

export interface KeySection {
  title: string;
  entries: KeyEntry[];
}

/**
 * The key to the city: every kind of building with its word, and what windows, doors, ground, people and cars
 * mean. The legend line names the most important ones; the key is the whole list and opens on demand. Only what
 * this city shows is listed (no gravel without a removed type), except the kinds of buildings: of those all that
 * occur, or all of them without a city. A kind the renderer still draws as another one says so instead of
 * describing a look nobody sees (`lookOfForm`). `night`: dark mode; the samples have the colours of the night,
 * and the lit and the dark windows are explained. `airport`: the renderer shows the airport in the land
 * beyond the land; without it the key does not name one. `landscape`: the renderer draws the landscape and the
 * land abroad; the key then explains what of them this city has (`landKey`), and the water is named there. `flat`:
 * the 2D map; the key says what brightness means there and what only the 3D city shows, in place of the
 * facades and the life in the streets, and the kinds of buildings go without their look. `agents`: false where no
 * agent can connect (the static demo, `Bridge.limits`); the airport then says why its gates are empty. `calm`: nothing
 * moves by itself (reduced motion, the lowest graphics level); the airport then says what stands, not what lands.
 */
export function cityKey(city: CityPackage | null, night = false, airport = false, landscape = false, flat = false, agents = true, calm = false): KeySection[] {
  const counts = new Array<number>(BUILDING_FORMS.length).fill(0);
  let buildings = 0;
  let guessed = false;
  let landmarks = false;
  let spires = false;
  let generated = false;
  let tests = false;
  let missing = false;
  let regions = false;
  if (city) {
    for (let i = 0; i < city.nodeCount; i++) {
      const kind = city.kind[i];
      const flags = city.flags[i]!;
      if (kind === NodeKind.Building) {
        buildings++;
        const form = formOf(city, i);
        if (form < counts.length) counts[form] = counts[form]! + 1;
        if (isGuessed(city, i)) guessed = true;
        if (flags & Flag.Landmark) landmarks = true;
        if (flags & Flag.Spire) spires = true;
        if (flags & Flag.Generated) generated = true;
      } else if (kind === NodeKind.City) {
        if (flags & Flag.Test) tests = true;
        if (flags & Flag.NotAnalyzed) missing = true;
      } else if (kind === NodeKind.Region) regions = true;
    }
  }
  const forms: KeyEntry[] = buildingForms()
    .filter((f) => buildings === 0 || counts[f.form]! > 0)
    .map((f) => ({
      word: f.word,
      meaning: f.meaning,
      ...(flat ? {} : { look: lookOfForm(f.form, f.look) }),
      ...(buildings > 0 ? { count: counts[f.form]! } : {}),
    }));
  if (guessed) forms.push({ word: m("paleWord"), meaning: m("paleMeaning") });
  if (landmarks) forms.push({ swatch: "box", color: townColor("landmark", night), word: m("landmarkWord"), meaning: m("landmarkMeaning") });
  if (spires) forms.push({ word: m("spireWord"), meaning: m("spireMeaning") });
  // Generated code (a grid of prefab panels): named only where the city has some.
  if (generated && !flat) forms.push({ word: m("generatedWord"), meaning: m("generatedMeaning") });

  const facade: KeyEntry[] = [{ swatch: "box", color: townColor("window", night), word: m("windowsWord"), meaning: city ? windowsText(city, true) : m("perStorey") }];
  if (night && hasNightWindows(city)) {
    facade.push(
      { swatch: "box", color: townColor("windowLit", true), word: m("litWord"), meaning: m("litMeaning") },
      { word: m("darkWord"), meaning: m("darkMeaning") },
    );
  }
  facade.push(
    { swatch: "box", color: townColor("door", night), word: m("doorWord"), meaning: m("doorMeaning") },
    { word: m("noDoorWord"), meaning: m("notPublic") },
  );
  // Wall material from close by: it repeats the kind of building at eye level.
  facade.push(wallMaterialKey());

  const ground: KeyEntry[] = [{ swatch: "box", color: townColor("park", night), word: m("parkWord"), meaning: m("parkMeaning") }];
  // The kinds of parks, on the 2D map in the quieter tones it draws them in (`parkMapColor`).
  if (city?.stage === "full") ground.push(...parkKey(city, night, flat));
  // The car parks: on free land of a project other projects depend on (`car-park-text.ts`).
  ground.push(...carParkKey(city, night, flat));
  if (city?.brownfields && city.brownfields.length > 0) ground.push({ swatch: "box", color: townColor("gravel", night), word: m("gravelWord"), meaning: m("gravelMeaning") });
  ground.push({ swatch: "box", color: townColor("street", night), word: m("streetWord"), meaning: m("streetMeaning") });
  const land = landscape ? landKey(city, night) : [];
  // The water as the land key writes it: core's legend in the language of the window, split into word and meaning.
  const water = LANDSCAPE_TEXT_L[Landscape.Water];
  const keyWord = splitLegend(water.legend).word;
  const drawnWater = land.some((s) => s.entries.some((e) => e.word === keyWord));
  if (regions && !drawnWater) ground.push({ swatch: "box", color: townColor("water", night), word: water.word, meaning: m("waterMeaning") });
  if (tests) ground.push({ swatch: "outline", word: m("fenceWord"), meaning: m("fenceMeaning") });
  if (missing) ground.push({ swatch: "outline", word: m("hatchedWord"), meaning: m("hatchedMeaning") });

  const life: KeyEntry[] = [];
  if (!city || city.fanIn) life.push({ word: m("peopleWord"), meaning: m("peopleMeaning") });
  if (!city || (city.links && city.links.length > 0)) life.push({ word: m("carsWord"), meaning: m("carsMeaning") });
  // A queue is named where the city has a way on which the traffic stands (`wayJammed`), and without a city.
  if (!city || (landscape && hasJam(city))) life.push({ word: m("jamWord"), meaning: m("jamMeaning") });
  life.push({ word: m("treesWord"), meaning: m("treesMeaning") });

  const map: KeyEntry[] = [
    { word: m("shadeWord"), meaning: m("shadeMeaning") },
    { word: m("notOnMapWord"), meaning: m("notOnMapMeaning") },
  ];
  const sections: KeySection[] = flat
    ? [{ title: m("onTheMap"), entries: map }, { title: m("buildings"), entries: forms }, { title: m("ground"), entries: ground }, ...specialKey(city, night, true), ...land]
    : [
        { title: m("buildings"), entries: forms },
        { title: m("windowsDoors"), entries: facade },
        { title: m("ground"), entries: ground },
        { title: m("life"), entries: life },
        // Special places: one line per kind this city shows (`special-text.ts`).
        ...specialKey(city, night),
        ...land,
      ];
  if (airport) sections.push({ title: m("beyond"), entries: airportKey(night, agents, flat || calm) });
  return sections;
}

const FAMILY_TEXT: Readonly<Record<ParkFamily, readonly [string, string]>> = {
  [ParkFamily.Playground]: ["playgroundWord", "playgroundMeaning"],
  [ParkFamily.Schoolyard]: ["schoolyardWord", "schoolyardMeaning"],
  [ParkFamily.Allotments]: ["allotmentsWord", "allotmentsMeaning"],
  [ParkFamily.Garden]: ["gardenWord", "gardenMeaning"],
  [ParkFamily.Fountain]: ["fountainWord", "fountainMeaning"],
  [ParkFamily.Works]: ["worksWord", "worksMeaning"],
  [ParkFamily.CityPark]: ["cityParkWord", "cityParkMeaning"],
  [ParkFamily.Neutral]: ["neutralParkWord", "neutralParkMeaning"],
};

/**
 * The kinds of parks in the key: one line for every family this city has, with what it says about its
 * district; parks without a meaning as one line of their own. `flat`: the samples in the tones of a map from above
 * (the 2D map, the mini map), where a park shows its kind as a quiet tone of the green; the city park keeps the
 * colour of its pond, which both show.
 */
export function parkKey(city: CityPackage, night = false, flat = false): KeyEntry[] {
  return familiesOf(greensOf(city).style).map((family) => {
    const swatch = FAMILY_SWATCH[family];
    const color = flat && family !== ParkFamily.CityPark ? parkMapColor(family, night) : swatch === "park" ? townColor("park", night) : PARK_COLORS[swatch][night ? "night" : "day"];
    const [word, meaning] = FAMILY_TEXT[family];
    return { swatch: "box", color, word: m(word as "playgroundWord"), meaning: m(meaning as "playgroundMeaning") };
  });
}

/**
 * The airport in the key: it is not part of the solution, it shows who works on it. `agents`: false where no
 * agent can connect (the static demo): the key then says so, and leaves out the light of a working agent and the
 * traffic of its tool calls. `calm`: nothing moves by itself (the map, reduced motion, the lowest graphics level), so
 * the key says what stands there instead of what lands.
 */
export function airportKey(night = false, agents = true, calm = false): KeyEntry[] {
  const airport: KeyEntry = { swatch: "box", color: townColor("runway", night), word: m("airportWord"), meaning: m(agents ? "airportMeaning" : "airportMeaningNoAgents") };
  if (!agents) return [airport];
  return [
    airport,
    { swatch: "box", color: night ? AGENT_COLOR.night : AGENT_COLOR.day, word: m("towerWord"), meaning: m("towerMeaning") },
    { swatch: "box", color: townColor("apron", night), word: m("smallAircraftWord"), meaning: m(calm ? "smallAircraftMeaningStill" : "smallAircraftMeaning") },
  ];
}

/** True where the city has a way on which the traffic stands: against the flow, inside a cycle, or to a closed border crossing. */
function hasJam(city: CityPackage): boolean {
  if (hasLandscape(city)) {
    const s = summarizeLandscape(city);
    if (s.against > 0 || s.cycles > 0) return true;
  }
  return hasAbroad(city) && city.abroad.gates.some((g) => g.closed === true);
}

function hasNotAnalysed(city: CityPackage): boolean {
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.City && city.flags[i]! & Flag.NotAnalyzed) return true;
  return false;
}

// ---------------------------------------------------------------------------------------------------------
// List (key L)

export interface ListColumn {
  key: string;
  label: string;
  numeric?: boolean;
}

export interface ListRow {
  /** Node to select on click; null if the row has no place in the city (unknown ID). */
  index: number | null;
  /** A member the row stands for: a click also opens its code, so its floor shows in the building. */
  open?: string;
  /** Nodes the row stands for (a cycle of the lens Architecture): a click selects and frames them. */
  members?: readonly number[];
  /**
   * A click flies to the node and leaves the selection as it is (a station of the lens Path: selecting it would ask
   * another question and the way would be gone).
   */
  look?: boolean;
  cells: Record<string, string | number>;
  /** What a cell shows where it differs from the value it sorts by ("at least 65,534", "very high" for tier 4). */
  shown?: Record<string, string>;
}

export interface ListModel {
  title: string;
  columns: ListColumn[];
  rows: ListRow[];
  /**
   * Views of the same lens the list can switch between ("Types", "Districts"), and switches that narrow it ("high
   * or above"); both are settings of the list, not of the scene. The window calls back with the `id`.
   */
  tabs?: ListToggle[];
  chips?: ListToggle[];
  /** Entries in all where the rows hold only the first of them (the badge of the list counts these). */
  total?: number;
  /** One line under the table: the totals ("1,520 types · 46 high or above · 120,345 lines"). */
  footer?: string;
  /** Further tables under the first one, each with a heading ("Cities with more than one layer"). */
  sections?: { title: string; columns: ListColumn[]; rows: ListRow[] }[];
  /** Under the title when the list is empty for a reason (the filter, or no data). */
  empty?: string;
}

/** A tab or a switch of a list. */
export interface ListToggle {
  id: string;
  label: string;
  on: boolean;
  title?: string;
  disabled?: boolean;
}

export type SortDirection = "asc" | "desc";

export function sortRows(rows: readonly ListRow[], key: string, direction: SortDirection): ListRow[] {
  const sign = direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = a.cells[key] ?? "";
    const y = b.cells[key] ?? "";
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en", { sensitivity: "base", numeric: true });
    return sign * c;
  });
}

/**
 * What makes a row of the list the same row after the list is drawn anew (another sorting, new numbers, a filter): its
 * node, member or cycle, and its words (two relations to the same type differ in their kind); not its numbers, which
 * a new analysis may change.
 */
export function listRowKey(row: ListRow, columns: readonly ListColumn[]): string {
  const words = columns.map((c) => row.cells[c.key]).filter((v): v is string => typeof v === "string");
  return [row.index ?? "-", row.open ?? "", row.members?.join(",") ?? "", ...words].join("|");
}

/**
 * Relations of the focus as rows: one row per arc, with the end that is not selected as "name". An arc between
 * two nodes outside the selection (second step) names its far end and says via what it is reached.
 */
export function relationRows(arcs: readonly Arc[], selected: readonly string[], indexOf: (id: string) => number | undefined, label: (id: string) => string): ListModel {
  const focus = new Set(selected);
  // Ends of the direct relations: an arc of the second step runs from one of them to the far end, or back.
  const near = new Set<string>();
  for (const a of arcs) if (focus.has(a.from) || focus.has(a.to)) near.add(a.from).add(a.to);
  const rows: ListRow[] = arcs.map((a) => {
    const direct = focus.has(a.from) || focus.has(a.to);
    const incoming = direct ? focus.has(a.to) && !focus.has(a.from) : near.has(a.to) && !near.has(a.from);
    const other = incoming ? a.from : a.to;
    const via = direct ? "" : label(incoming ? a.to : a.from);
    return {
      index: indexOf(other) ?? null,
      cells: {
        name: label(other),
        direction: incoming ? m("usesSelection") : m("usedBySelection"),
        kind: KIND_WORDS[a.kind] ?? a.kind,
        places: a.count,
        steps: a.distance,
        via,
        ...(a.uncertain ? { certain: uncertainText(a.uncertainReason) } : {}),
      },
    };
  });
  // Why a relation is uncertain: a column of its own only where the model names a reason, so a
  // list of an older model stays as it was.
  const reasons = arcs.some((a) => a.uncertain && a.uncertainReason);
  return {
    title: m("relationsOf", { count: rows.length, names: selected.map(label).join(", ") }),
    columns: [
      { key: "name", label: m("colName") },
      { key: "direction", label: m("colDirection") },
      { key: "kind", label: m("colKind") },
      { key: "places", label: m("colPlaces"), numeric: true },
      { key: "steps", label: m("colSteps"), numeric: true },
      { key: "via", label: m("colVia") },
      ...(reasons ? [{ key: "certain", label: "" }] : []),
    ],
    rows: sortRows(rows, "places", "desc"),
  };
}

/**
 * Relations of one member as rows (the arcs start at its floor): one row per member that uses it or that it uses.
 * `name` is the name of the member itself, "InvoiceService.Issue".
 */
export function memberRelationRows(r: MemberRelations, name: string, indexOf: (id: string) => number | undefined): ListModel {
  const row = (x: MemberRelations["callers"][number], incoming: boolean): ListRow => ({
    index: indexOf(x.type) ?? null,
    cells: {
      name: relationName(x),
      direction: incoming ? m("usesMember") : m("usedByMember"),
      kind: KIND_WORDS[x.edge] ?? x.edge,
      places: x.count,
      certain: x.uncertain ? uncertainText(x.uncertainReason) : "",
    },
  });
  const rows = [...r.callers.map((x) => row(x, true)), ...r.callees.map((x) => row(x, false))];
  const more = r.moreCallers + r.moreCallees;
  return {
    title: more > 0 ? m("relationsOfMore", { count: rows.length, names: name, more }) : m("relationsOf", { count: rows.length, names: name }),
    columns: [
      { key: "name", label: m("colMember") },
      { key: "direction", label: m("colDirection") },
      { key: "kind", label: m("colKind") },
      { key: "places", label: m("colPlaces"), numeric: true },
      { key: "certain", label: "" },
    ],
    rows: sortRows(rows, "places", "desc"),
  };
}

/** What a place contains, one row per child: name, kind, number of types. */
export function contentRows(city: CityPackage, index: number): ListModel {
  const rows: ListRow[] = childrenOf(city, index).map((c) => {
    const s = summarize(city, c, 0);
    return {
      index: c,
      cells: {
        name: labelOf(city, c),
        kind: KIND_NAMES[city.kind[c] as NodeKind],
        building: buildingWord(city, c),
        types: city.kind[c] === NodeKind.Building ? 1 : s.buildings,
        height: Math.round(city.height[c]!),
      },
    };
  });
  const types = rows.filter((r) => r.cells.kind === KIND_NAMES[NodeKind.Building]).length;
  // Only types: their height says more than "1 type". The kind of building is named wherever there are types.
  const building = rows.length > 0 && types === rows.length;
  const columns: ListColumn[] = [
    { key: "name", label: m("colName") },
    { key: "kind", label: m("colKind") },
  ];
  if (types > 0) columns.push({ key: "building", label: m("colBuilding") });
  columns.push(building ? { key: "height", label: m("colHeight"), numeric: true } : { key: "types", label: m("colTypes"), numeric: true });
  return {
    title: m("parts", { place: index === 0 ? m("theSolution") : labelOf(city, index), count: rows.length }),
    columns,
    rows: sortRows(rows, building ? "height" : "types", "desc"),
  };
}

// ---------------------------------------------------------------------------------------------------------
// Ask the agent: a question with the symbol in it, for the clipboard

/**
 * The question in the language of the window: the person writes in the chat in that language. `kindName` is a word
 * of `KIND_NAMES`; in German it gets its article ("den Typ", "das Projekt").
 */
export function askText(name: string, kindName: string, where: string): string {
  const kind = locale() === "de" ? (ACCUSATIVE_DE[kindName] ?? kindName) : kindName;
  return where ? m("askWhere", { kind, name, where }) : m("ask", { kind, name });
}
