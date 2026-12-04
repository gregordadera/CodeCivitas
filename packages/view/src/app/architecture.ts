/**
 * The lens "Architecture": where does the code break the rules? Cycles as closed rings, relations against
 * the direction of the layers in a warning colour. The findings come from core (`architectureOf` in
 * `lens-architecture.ts`) over the type relations the package carries (`CityPackage.relations`), the same function
 * `look` uses, so the window names the cycles and cuts the agent names. At 100,000 types it costs about half a second
 * once per package, so the window computes it beside the city (`architecture-source.ts`).
 *
 * What the city shows, at dusk:
 * - **A cycle of types** glows in the ring colour, and its relations are drawn as arcs between its members: a closed
 *   ring. A cycle with a direction (`clear`) has its weakest closing relation dashed and lighter, with the scissors
 *   at its start ("✂ B → A · 1 place"): the place to cut.
 * - **A knot** (`KNOT_SIZE` members or more) does not glow: lighting up most of a city says nothing. Its members are
 *   hatched in a quiet tint of the ring colour, and a sign at the city that holds most of them names it ("knot of
 *   1,472 types"). Findings against the layers inside a knot still glow.
 * - **Cycles of districts and of cities** are frames on the ground of their members, in the ring colour; the
 *   relations among cities of a cycle are arcs, the closing ones dashed.
 * - **Against the layers**: the type that depends on a higher layer glows in the warning colour; the type it depends
 *   on is darker and dotted; the strongest examples of every pair of layers are arcs in the warning colour (they
 *   narrow towards the higher layer) and carry the pair ("Domain → Presentation").
 * - **Against the flow**: the strongest relations between cities that run against the dependency rank, as arcs in
 *   the warning colour.
 * - Cycles that need a test or generated code are left out unless asked for (`ArchitectureFilter.tests`); then they
 *   glow dimly.
 * Every finding can be hidden from the filter bar and the panel Lenses (`ArchitectureFilter`, a setting of the view).
 *
 * No DOM here, tested in Node.
 */

import {
  ArchitectureBit,
  architectureRows,
  classOf,
  COUNTER_FLOW_LIMIT,
  EDGE_KINDS,
  kindOfBits,
  isUncertainBits,
  NodeKind,
  type Arc,
  type ArchitectureCycle,
  type ArchitectureResult,
  type CityGraph,
  type CityPackage,
  type CycleEdge,
  type KnownEdgeKind,
} from "@codecivitas/core";
import { NodeState, type ArcLabel, type LotMark, type RenderArc } from "../render/types.js";
import { type KeyRow, type LensKey } from "../ui/lens-key.js";
import type { LegendItem, ListModel, ListRow } from "../ui/panels.js";
import { labelOf, placeText } from "../ui/places.js";
import { dayPaint } from "./lens-tiers.js";
import { layerStyleKeyNote, layerStyleLegendItem } from "./layer-style.js";
import { hasInfrastructure } from "./layers.js";
import type { LayerStyle } from "./status-fields.js";
import type { RelationPaint } from "./relations.js";
import { formatNumber } from "../ui/number.js";
import { capital, localeVersion, localTable, messages } from "../i18n/i18n.js";
import {
  architectureSummary as architectureSummaryText,
  cycleBand as cycleBandText,
} from "../i18n/core/architecture.js";
import { moreTextDe, NOM_F, NOM_M, NOM_N, placeGenderDe } from "../i18n/core/more-de.js";

const m = messages("lens.architecture", {
  cut: { en: { one: "✂ {from} → {to} · {count} place", other: "✂ {from} → {to} · {count} places" }, de: { one: "✂ {from} → {to} · {count} Stelle", other: "✂ {from} → {to} · {count} Stellen" } },
  knotLabel: { en: { one: "knot of {count} type", other: "knot of {count} types" }, de: { one: "Knoten aus {count} Typ", other: "Knoten aus {count} Typen" } },
  knotLabelNoWeak: {
    en: { one: "knot of {count} type · no single weak point", other: "knot of {count} types · no single weak point" },
    de: { one: "Knoten aus {count} Typ · keine einzelne Schwachstelle", other: "Knoten aus {count} Typen · keine einzelne Schwachstelle" },
  },
  ringViaTests: {
    en: { one: "ring through tests or generated code: {count} type", other: "ring through tests or generated code: {count} types" },
    de: { one: "Ring über Tests oder generierten Code: {count} Typ", other: "Ring über Tests oder generierten Code: {count} Typen" },
  },
  cityCycle: { en: { one: "cycle of {count} city", other: "cycle of {count} cities" }, de: { one: "Zyklus aus {count} Stadt", other: "Zyklus aus {count} Städten" } },
  notKnown: {
    en: "the type relations are not in this city package (an older layout); the server's look still knows them",
    de: "die Typbeziehungen sind nicht in diesem Stadtpaket (ein älteres Layout); der Server kennt sie über look noch",
  },
  pending: { en: "finding cycles …", de: "suche Zyklen …" },
  pendingNote: { en: "Finding cycles … This takes a moment in a large solution, once.", de: "Suche Zyklen … In einer großen Solution dauert das einmal einen Moment." },
  title: { en: "Architecture · cycles and relations against the layers", de: "Architektur · Zyklen und Beziehungen gegen die Schichten" },
  waiting: { en: "Waiting for the buildings.", de: "Warte auf die Gebäude." },
  waitingLine: { en: "waiting for the buildings", de: "warte auf die Gebäude" },
  daylight: { en: "{sentence}. The city stays in daylight.", de: "{sentence}. Die Stadt bleibt im Tageslicht." },
  hidden: { en: "hidden", de: "ausgeblendet" },
  shown: { en: "shown", de: "gezeigt" },
  none: { en: "none", de: "keine" },
  typeCycles: { en: "cycles of types", de: "Zyklen von Typen" },
  typeCyclesTitle: {
    en: { one: "{count} cycle of fewer than {knot} types, {types} in them: rings of arcs", other: "{count} cycles of fewer than {knot} types, {types} in them: rings of arcs" },
    de: { one: "{count} Zyklus mit weniger als {knot} Typen, {types} darin: Ringe aus Bögen", other: "{count} Zyklen mit weniger als {knot} Typen, {types} darin: Ringe aus Bögen" },
  },
  typeCount: { en: { one: "{count} type", other: "{count} types" }, de: { one: "{count} Typ", other: "{count} Typen" } },
  knot: { en: "knot", de: "Knoten" },
  knotTitle: { en: "A cycle of {knot} types or more: hatched and named, it does not glow", de: "Ein Zyklus aus {knot} Typen oder mehr: schraffiert und benannt, er leuchtet nicht" },
  weakest: { en: "✂ weakest closing relation", de: "✂ schwächste schließende Beziehung" },
  whereToCut: { en: "where to cut", de: "hier schneiden" },
  districtCycles: { en: "cycles of districts", de: "Zyklen von Vierteln" },
  districtCyclesTitle: { en: "Namespaces of one project that depend on each other: frames on the ground", de: "Namespaces eines Projekts, die voneinander abhängen: Rahmen am Boden" },
  cityCycles: { en: "cycles of cities", de: "Zyklen von Städten" },
  cityCyclesTitle: { en: "Projects that depend on each other", de: "Projekte, die voneinander abhängen" },
  higherLayer: { en: "depends on a higher layer", de: "hängt von höherer Schicht ab" },
  relationCount: { en: { one: "{count} relation", other: "{count} relations" }, de: { one: "{count} Beziehung", other: "{count} Beziehungen" } },
  higherLayerTitle: { en: "Types with a relation against the direction of the layers", de: "Typen mit einer Beziehung gegen die Richtung der Schichten" },
  lowerLayer: { en: "a lower layer depends on it", de: "eine tiefere Schicht hängt davon ab" },
  lowerLayerTitle: { en: "Types a lower layer depends on: darker, dotted", de: "Typen, von denen eine tiefere Schicht abhängt: dunkler, gepunktet" },
  flowRow: { en: "between cities against the flow", de: "zwischen Städten gegen den Strom" },
  flowRowTitle: {
    en: "Relations from a city to one it should not depend on by the dependency rank; the {count} strongest drawn",
    de: "Beziehungen von einer Stadt zu einer, von der sie nach dem Rang der Abhängigkeiten nicht abhängen sollte; die {count} stärksten gezeichnet",
  },
  viaTestsRow: { en: "cycles through tests or generated code", de: "Zyklen über Tests oder generierten Code" },
  viaTestsTitle: { en: "Cycles that need a type of a test project or generated code", de: "Zyklen, die einen Typ aus einem Testprojekt oder generierten Code brauchen" },
  directionNote: {
    en: "A cycle with a direction: the relations that close it carry at most {percent} % of its weight, and the weakest is the place to cut (✂). Otherwise it is a knot without a single weak point.",
    de: "Ein Zyklus mit Richtung: Die Beziehungen, die ihn schließen, tragen höchstens {percent} % seines Gewichts, und die schwächste ist die Stelle zum Schneiden (✂). Sonst ist er ein Knoten ohne einzelne Schwachstelle.",
  },
  layersNote: {
    en: "Against the layers: in the order of the lens Layers, top down. Of {relations}: {certain} between certain layers, {byProvider} with a layer derived by the provider, {byNames} with one derived from names.",
    de: "Gegen die Schichten: in der Reihenfolge der Linse Schichten, von oben nach unten. Von {relations}: {certain} zwischen sicheren Schichten, {byProvider} mit einer Schicht vom Analysewerkzeug, {byNames} mit einer aus den Namen abgeleiteten.",
  },
  inversion: { en: "{upper} is listed below {lower}, the reverse of the usual order.", de: "{upper} steht unter {lower}, umgekehrt zur üblichen Reihenfolge." },
  noLayers: { en: "No layers known: nothing to be against. The lens Layers says why.", de: "Keine Schichten bekannt: Es gibt nichts, wogegen eine Beziehung laufen könnte. Die Linse Schichten sagt, warum." },
  nestedNote: {
    en: "Nested types count as their outer type. Only type relations of this solution; cycles of types among production code.",
    de: "Verschachtelte Typen zählen als ihr äußerer Typ. Nur Beziehungen zwischen Typen dieser Solution; Zyklen von Typen nur im Produktivcode.",
  },
  cyclesCount: { en: "cycles {count}", de: "Zyklen {count}" },
  knotOf: { en: "knot of {count}", de: "Knoten aus {count}" },
  knotsOfThem: {
    en: { one: "{count} of them a knot ({sizes} types)", other: "{count} of them knots ({sizes} types)" },
    de: { one: "davon {count} Knoten ({sizes} Typen)", other: "davon {count} Knoten ({sizes} Typen)" },
  },
  sizesAnd: { en: "{list} and {last}", de: "{list} und {last}" },
  knotsRow: { en: "of them knots", de: "davon Knoten" },
  clean: { en: "No cycles, no breaches ✓", de: "Keine Zyklen, keine Verstöße ✓" },
  cleanTitle: {
    en: "Checked: cycles of types, districts and cities, relations against the layers and against the flow. None found, so the city stays in daylight.",
    de: "Geprüft: Zyklen von Typen, Vierteln und Städten, Beziehungen gegen die Schichten und gegen den Strom. Nichts gefunden, darum bleibt die Stadt im Tageslicht.",
  },
  cleanLayers: {
    en: "Checked: cycles of types, districts and cities, relations against the flow (no layers known). None found, so the city stays in daylight.",
    de: "Geprüft: Zyklen von Typen, Vierteln und Städten, Beziehungen gegen den Strom (keine Schichten bekannt). Nichts gefunden, darum bleibt die Stadt im Tageslicht.",
  },
  districtsCities: { en: "districts {districts} · cities {cities}", de: "Viertel {districts} · Städte {cities}" },
  againstLayersCount: { en: "against the layers {count}", de: "gegen die Schichten {count}" },
  againstFlowCount: { en: "against the flow {count}", de: "gegen den Strom {count}" },
  pendingTitle: { en: "The cycles of a large solution take a moment, once", de: "Die Zyklen einer großen Solution brauchen einmal einen Moment" },
  relationsNotKnown: { en: "relations not known", de: "Beziehungen nicht bekannt" },
  chipHidden: { en: "{what} hidden", de: "{what} ausgeblendet" },
  chipShow: { en: "Show: {what}", de: "Zeigen: {what}" },
  chipChecked: { en: "Checked: no {what}", de: "Geprüft: keine {what}" },
  chipHide: { en: "Hide: {what}", de: "Ausblenden: {what}" },
  typeCyclesChip: { en: { one: "{count} cycle of types", other: "{count} cycles of types" }, de: { one: "{count} Zyklus von Typen", other: "{count} Zyklen von Typen" } },
  districtsChip: { en: "{count} of districts", de: "{count} von Vierteln" },
  citiesChip: { en: "{count} of cities", de: "{count} von Städten" },
  againstLayersChip: { en: "{count} against the layers", de: "{count} gegen die Schichten" },
  againstFlowChip: { en: "{count} against the flow", de: "{count} gegen den Strom" },
  againstLayers: { en: "against the layers", de: "gegen die Schichten" },
  againstFlow: { en: "against the flow", de: "gegen den Strom" },
  relationsAgainstLayers: { en: "relations against the layers", de: "Beziehungen gegen die Schichten" },
  relationsAgainstFlow: { en: "relations between cities against the flow", de: "Beziehungen zwischen Städten gegen den Strom" },
  withTestsChip: { en: "with tests and generated code ({count})", de: "mit Tests und generiertem Code ({count})" },
  withTestsChipTitle: { en: "Leave out the cycles that need tests or generated code", de: "Zyklen weglassen, die Tests oder generierten Code brauchen" },
  swTypes: { en: "Cycles of types", de: "Zyklen von Typen" },
  swTypesTitle: { en: "Rings of types that depend on each other", de: "Ringe von Typen, die voneinander abhängen" },
  swDistricts: { en: "Cycles of districts", de: "Zyklen von Vierteln" },
  swDistrictsTitle: { en: "Namespaces of one project in a ring", de: "Namespaces eines Projekts im Ring" },
  swCities: { en: "Cycles of cities", de: "Zyklen von Städten" },
  swCitiesTitle: { en: "Projects in a ring", de: "Projekte im Ring" },
  swLayers: { en: "Against the layers", de: "Gegen die Schichten" },
  swLayersTitle: { en: "Relations from a lower layer to a higher one", de: "Beziehungen von einer tieferen zu einer höheren Schicht" },
  swFlow: { en: "Against the flow", de: "Gegen den Strom" },
  swFlowTitle: { en: "Relations between cities against the dependency rank", de: "Beziehungen zwischen Städten gegen den Rang der Abhängigkeiten" },
  swTests: { en: "With tests and generated code", de: "Mit Tests und generiertem Code" },
  // The members of a cycle after a colon: types (der Typ), districts (das Viertel) or cities (die Stadt).
  namesMore: { en: "{names} and {count} more", de: moreTextDe("{names} und {count} {weitere}", NOM_M) },
  namesMoreN: { en: "{names} and {count} more", de: moreTextDe("{names} und {count} {weitere}", NOM_N) },
  namesMoreF: { en: "{names} and {count} more", de: moreTextDe("{names} und {count} {weitere}", NOM_F) },
  inKnot: { en: { one: "In a knot of {count} type{across}.", other: "In a knot of {count} types{across}." }, de: { one: "In einem Knoten aus {count} Typ{across}.", other: "In einem Knoten aus {count} Typen{across}." } },
  across: { en: { one: " across {count} city", other: " across {count} cities" }, de: { one: ", verteilt auf {count} Stadt", other: ", verteilt auf {count} Städte" } },
  inTypeCycle: { en: { one: "In a cycle of {count} type: {names}.", other: "In a cycle of {count} types: {names}." }, de: { one: "In einem Zyklus aus {count} Typ: {names}.", other: "In einem Zyklus aus {count} Typen: {names}." } },
  inDistrictCycle: {
    en: { one: "In a cycle of {count} district: {names}.", other: "In a cycle of {count} districts: {names}." },
    de: "In einem Zyklus aus {count} Vierteln: {names}.",
  },
  inCityCycle: { en: { one: "In a cycle of {count} city: {names}.", other: "In a cycle of {count} cities: {names}." }, de: { one: "In einem Zyklus aus {count} Stadt: {names}.", other: "In einem Zyklus aus {count} Städten: {names}." } },
  weakestLine: {
    en: { one: "Weakest closing relation: {from} → {to} ({count} place{all}).", other: "Weakest closing relation: {from} → {to} ({count} places{all})." },
    de: { one: "Schwächste schließende Beziehung: {from} → {to} ({count} Stelle{all}).", other: "Schwächste schließende Beziehung: {from} → {to} ({count} Stellen{all})." },
  },
  closingAll: { en: ", {count} closing in all", de: ", {count} schließende insgesamt" },
  noWeakPoint: { en: "No single weak point: the closing relations carry {percent} % of its weight.", de: "Keine einzelne Schwachstelle: Die schließenden Beziehungen tragen {percent} % seines Gewichts." },
  closedByUncertain: { en: "Only relations the provider marks uncertain close it.", de: "Nur Beziehungen, die das Analysewerkzeug als unsicher markiert, schließen ihn." },
  viaTestsCard: {
    en: { one: "In a cycle of {count} type only through tests or generated code.", other: "In a cycle of {count} types only through tests or generated code." },
    de: { one: "In einem Zyklus aus {count} Typ, nur über Tests oder generierten Code.", other: "In einem Zyklus aus {count} Typen, nur über Tests oder generierten Code." },
  },
  itsLayer: { en: "its layer", de: "seine Schicht" },
  aHigherLayer: { en: "a higher layer", de: "einer höheren Schicht" },
  againstCard: { en: "Against the layers: {own} depends on {upper}.", de: "Gegen die Schichten: {own} hängt von {upper} ab." },
  lowerCard: { en: "A lower layer depends on it, against the layers.", de: "Eine tiefere Schicht hängt davon ab, gegen die Schichten." },
  noFindingType: { en: "No finding: in no cycle, and nothing against the layers.", de: "Kein Befund: in keinem Zyklus und nichts gegen die Schichten." },
  noDistrictCycle: { en: "In no cycle of districts.", de: "In keinem Zyklus von Vierteln." },
  cityInCycles: { en: { one: "{count} type in cycles of types.", other: "{count} types in cycles of types." }, de: { one: "{count} Typ in Zyklen von Typen.", other: "{count} Typen in Zyklen von Typen." } },
  cityAgainstLayers: {
    en: { one: "{count} relation against the layers.", other: "{count} relations against the layers." },
    de: { one: "{count} Beziehung gegen die Schichten.", other: "{count} Beziehungen gegen die Schichten." },
  },
  cityAgainstFlow: {
    en: { one: "{count} relation to cities it should not depend on (against the flow).", other: "{count} relations to cities it should not depend on (against the flow)." },
    de: { one: "{count} Beziehung zu Städten, von denen sie nicht abhängen sollte (gegen den Strom).", other: "{count} Beziehungen zu Städten, von denen sie nicht abhängen sollte (gegen den Strom)." },
  },
  noFindingHere: { en: "No finding here.", de: "Hier kein Befund." },
  cycleOf: { en: "cycle of {count}", de: "Zyklus aus {count}" },
  cycleViaTests: { en: "cycle through tests", de: "Zyklus über Tests" },
  usedAgainst: { en: "used against the layers", de: "benutzt gegen die Schichten" },
  noFinding: { en: "no finding", de: "kein Befund" },
  levelTypes: { en: "types", de: "Typen" },
  levelDistricts: { en: "districts", de: "Viertel" },
  levelCities: { en: "cities", de: "Städte" },
  levelTests: { en: "types (tests)", de: "Typen (Tests)" },
  kindViaTests: { en: "through tests", de: "über Tests" },
  kindDirection: { en: "with a direction", de: "mit Richtung" },
  kindNoWeak: { en: "no weak point", de: "ohne Schwachstelle" },
  citiesWhere: { en: "{count} cities", de: "{count} Städte" },
  places: { en: { one: "{count} place", other: "{count} places" }, de: { one: "{count} Stelle", other: "{count} Stellen" } },
  listFollows: { en: "The list follows in a moment.", de: "Die Liste folgt gleich." },
  serverLook: { en: "The server's look still gives the findings.", de: "look auf dem Server liefert die Befunde weiterhin." },
  sectionLayers: { en: "Against the layers", de: "Gegen die Schichten" },
  colLayers: { en: "Layers", de: "Schichten" },
  colRelations: { en: "Relations", de: "Beziehungen" },
  colTypes: { en: "Types", de: "Typen" },
  colOrigin: { en: "Origin", de: "Herkunft" },
  colStrongest: { en: "Strongest", de: "Stärkste" },
  originCertain: { en: "{count} certain", de: "{count} sicher" },
  originProvider: { en: "{count} by provider", de: "{count} vom Analysewerkzeug" },
  originNames: { en: "{count} from names", de: "{count} aus Namen" },
  sectionFlow: { en: "Between cities against the flow · the strongest of {count}", de: "Zwischen Städten gegen den Strom · die stärksten von {count}" },
  colCities: { en: "Cities", de: "Städte" },
  colPlaces: { en: "Places", de: "Stellen" },
  listTitle: { en: { one: "{count} cycle · {summary}", other: "{count} cycles · {summary}" }, de: { one: "{count} Zyklus · {summary}", other: "{count} Zyklen · {summary}" } },
  colLevel: { en: "Level", de: "Ebene" },
  colSize: { en: "Size", de: "Größe" },
  colKind: { en: "Kind", de: "Art" },
  colCut: { en: "Weakest cut", de: "Schwächster Schnitt" },
  colMembers: { en: "Members", de: "Mitglieder" },
  colWhere: { en: "Where", de: "Wo" },
  footer: {
    en: "Size bands of type cycles: {bands} · a click selects the members (more than {max}: frames them)",
    de: "Größen der Zyklen von Typen: {bands} · ein Klick wählt die Mitglieder aus (mehr als {max}: rahmt sie ein)",
  },
  noCycles: { en: "No cycles: the type relations have a direction everywhere.", de: "Keine Zyklen: Die Beziehungen der Typen haben überall eine Richtung." },
  filtersHide: { en: "The filters hide every cycle.", de: "Die Filter blenden alle Zyklen aus." },
});

const fmt = (n: number) => formatNumber(n);

/** Colours of the lens on the dark ground of the dusk. Ring and warning differ in hue and in lightness. */
export const ARCHITECTURE_COLORS = {
  /** A cycle: the ring, its members and the frames of districts and cities in cycles. */
  ring: "#ff6fb1",
  /** The weakest closing relation of a cycle with a direction: lighter, dashed. */
  cut: "#ffd0e6",
  /** Members of a knot: a quiet tint, hatched, not glowing. */
  knot: "#b0507f",
  /** Cycles that need tests or generated code, when shown. */
  viaTests: "#9a6a84",
  /** The type that depends on a higher layer, and relations against the layers or the flow. */
  warn: "#ffb238",
  /** The type a lower layer depends on: darker, dotted. */
  warnTo: "#b9822e",
  /** Relations between cities against the flow: a redder warning, from city to city. */
  flow: "#ff7a4d",
} as const;

/** From this many members a cycle is a knot: hatched and named instead of glowing. */
export const KNOT_SIZE = 50;
/** Cycles up to this many members show all their relations as arcs; larger ones show their cuts. */
export const RING_ARCS = 12;
/**
 * Cycles of cities up to this many members are drawn as frames and arcs; a larger one (in a solution where most
 * projects hang together) is named at its main city instead: framing nearly every city says nothing.
 */
export const CITY_RING = 5;
/** A selected building in a cycle up to this size shows the relations of its cycle. */
export const RING_SELECTED = 60;
/** Arcs drawn at most, as in the lens Relations. */
export const ARCHITECTURE_ARCS_MAX = 110;
/**
 * Examples of relations against the layers drawn per pair of layers, and relations against the flow drawn: enough to
 * see where, few enough that the rings of the cycles stay readable. The list has all of them.
 */
const EXAMPLES_PER_PAIR = 2;
const FLOW_ARCS = 8;
/** Labels at most. */
const LABELS_MAX = 24;
/** Members of a cycle the list selects one by one; beyond that the list frames them. */
export const SELECT_MEMBERS_MAX = 200;

/** What the lens shows; every finding can be hidden. A setting of the view, not of the scene. */
export interface ArchitectureFilter {
  types: boolean;
  districts: boolean;
  cities: boolean;
  layers: boolean;
  flow: boolean;
  /** Cycles that need a type of a test project or generated code (`viaTests`). Off by default. */
  tests: boolean;
}

export const DEFAULT_ARCHITECTURE_FILTER: ArchitectureFilter = Object.freeze({ types: true, districts: true, cities: true, layers: true, flow: true, tests: false }) as ArchitectureFilter;

export type ArchitectureState = ArchitectureResult | "pending" | null;

const isReady = (r: ArchitectureState): r is ArchitectureResult => r !== null && r !== "pending";

// --- the city ----------------------------------------------------------------------------------------------------

/** Nested buildings per outermost building, from the relations of the package; kept per graph. */
const nestedOf = new WeakMap<CityGraph, Map<number, number[]>>();
function nested(graph: CityGraph): Map<number, number[]> {
  let m = nestedOf.get(graph);
  if (m) return m;
  m = new Map();
  for (let v = 0; v < graph.nodeCount; v++) {
    const o = graph.outermost[v]!;
    if (o < 0 || o === v) continue;
    const list = m.get(o);
    if (list) list.push(v);
    else m.set(o, [v]);
  }
  nestedOf.set(graph, m);
  return m;
}

/** A relation between two members of a cycle (outermost types), all kinds summed. */
export interface RingRelation {
  from: number;
  to: number;
  locations: number;
  edges: number;
  /** The kind with the most code locations. */
  kind: KnownEdgeKind;
  /** Every relation behind it is uncertain. */
  uncertain: boolean;
}

/** The relations among the members of a type cycle, nested types counted as their outer type. */
export function ringRelations(graph: CityGraph, members: readonly number[]): RingRelation[] {
  const inside = new Set(members);
  const inner = nested(graph);
  const pairs = new Map<number, RingRelation & { byKind: number[]; certain: boolean }>();
  for (const o of members) {
    for (const v of [o, ...(inner.get(o) ?? [])]) {
      for (let k = graph.inStart[v]!, end = graph.inStart[v + 1]!; k < end; k++) {
        const a = graph.outermost[graph.inFrom[k]!]!;
        if (a === o || !inside.has(a)) continue;
        const key = a * graph.nodeCount + o;
        let p = pairs.get(key);
        if (!p) pairs.set(key, (p = { from: a, to: o, locations: 0, edges: 0, kind: "use", uncertain: true, byKind: EDGE_KINDS.map(() => 0), certain: false }));
        const bits = graph.inBits[k]!;
        p.locations += graph.inLocations[k]!;
        p.edges++;
        p.byKind[EDGE_KINDS.indexOf(kindOfBits(bits))]! += graph.inLocations[k]!;
        if (!isUncertainBits(bits)) p.certain = true;
      }
    }
  }
  return [...pairs.values()]
    .map(({ byKind, certain, ...p }) => ({ ...p, uncertain: !certain, kind: EDGE_KINDS[byKind.indexOf(Math.max(...byKind))]! }))
    .sort((a, b) => b.locations - a.locations || a.from - b.from || a.to - b.to);
}

const idOf = (city: CityPackage, i: number) => city.strings[city.idRef[i]!]!;

export function arcBetween(city: CityPackage, from: number, to: number, kind: KnownEdgeKind, locations: number, edges: number, uncertain: boolean, color: string, dashed = uncertain): RenderArc {
  const arc: Arc = { from: idOf(city, from), to: idOf(city, to), kind, count: Math.max(1, locations), edges: Math.max(1, edges), uncertain: dashed, distance: 1 };
  return { from, to, arc, color };
}

const sameEdge = (a: { from: number; to: number }, b: { from: number; to: number }) => a.from === b.from && a.to === b.to;

/** "✂ B → A · 1 place": the sign at the weakest closing relation. */
export function cutText(city: CityPackage, e: CycleEdge): string {
  return m("cut", { from: labelOf(city, e.from), to: labelOf(city, e.to), count: e.weight });
}

/** The city that holds most members of a cycle: where the sign of a knot stands. */
function mainCity(graph: CityGraph | null, city: CityPackage, members: readonly number[]): number {
  const count = new Map<number, number>();
  for (const v of members) {
    let c = graph ? graph.cityOf[v]! : -1;
    if (c < 0) for (let p = city.parent[v]!; p >= 0; p = city.parent[p]!) if (city.kind[p] === NodeKind.City) { c = p; break; }
    if (c >= 0) count.set(c, (count.get(c) ?? 0) + 1);
  }
  let best = members[0]!;
  let most = 0;
  for (const [c, n] of count) if (n > most || (n === most && c < best)) [best, most] = [c, n];
  return best;
}

/** The frame of a node on the ground (district, city). */
function frameOf(city: CityPackage, node: number, color: string): LotMark {
  const o = node * 4;
  return { x: city.lot[o]!, z: city.lot[o + 1]!, w: city.lot[o + 2]!, d: city.lot[o + 3]!, color };
}

export interface ArchitecturePaint extends RelationPaint {
  /** Frames on the ground: districts and cities in cycles. */
  marks: LotMark[];
}

const paints = new WeakMap<ArchitectureResult, Map<string, ArchitecturePaint>>();

/**
 * States, colours, arcs, labels and frames of the lens. Without relations the city stays in daylight; while the
 * findings are being computed (`"pending"`) it is at dusk with nothing lit yet.
 */
export function paintArchitecture(city: CityPackage | null, r: ArchitectureState, graph: CityGraph | null, filter: ArchitectureFilter = DEFAULT_ARCHITECTURE_FILTER, selected: readonly number[] = []): ArchitecturePaint {
  if (!city || city.stage !== "full" || r === null || (isReady(r) && !r.available)) return { ...dayPaint(), marks: [] };
  if (r === "pending") return { ...dayPaint(), daylight: "dusk", marks: [] };
  if (architectureClean(r)) return { ...dayPaint(), marks: [] };
  // The relations of the selection's cycle are drawn too: the paint depends on it only through that cycle.
  const focusCycle = selected.map((v) => r.types.cycleOf[v] ?? -1).find((c) => c >= 0 && r.types.cycles[c]!.members.length <= RING_SELECTED) ?? -1;
  const key = `${JSON.stringify(filter)}|${focusCycle}|${localeVersion()}`;
  let byKey = paints.get(r);
  if (!byKey) paints.set(r, (byKey = new Map()));
  const known = byKey.get(key);
  if (known) return known;

  const n = city.nodeCount;
  const C = ARCHITECTURE_COLORS;
  // Rising with strength, so the mini map shows a district in its strongest colour.
  const palette = [...city.palette];
  const at = {
    viaTests: palette.push(C.viaTests) - 1,
    knot: palette.push(C.knot) - 1,
    warnTo: palette.push(C.warnTo) - 1,
    warn: palette.push(C.warn) - 1,
    ring: palette.push(C.ring) - 1,
  };
  const colors = Uint16Array.from(city.color);
  const states = new Uint8Array(n);
  const cycles = r.types.cycles;
  for (let i = 0; i < n; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const b = r.bits[i]!;
    const c = filter.types && b & ArchitectureBit.InCycle ? r.types.cycleOf[i]! : -1;
    const knot = c >= 0 && cycles[c]!.members.length >= KNOT_SIZE;
    if (c >= 0 && !knot) {
      colors[i] = at.ring;
      states[i] = NodeState.Highlighted;
    } else if (filter.layers && b & ArchitectureBit.AgainstFrom) {
      colors[i] = at.warn;
      states[i] = NodeState.Highlighted;
    } else if (filter.layers && b & ArchitectureBit.AgainstTo) {
      colors[i] = at.warnTo;
      states[i] = NodeState.Highlighted | NodeState.Dotted;
    } else if (knot) {
      colors[i] = at.knot;
      states[i] = NodeState.Hatched;
    } else if (filter.tests && b & ArchitectureBit.ViaTests) {
      colors[i] = at.viaTests;
      states[i] = NodeState.Highlighted;
    } else states[i] = NodeState.Dimmed;
  }

  const arcs: RenderArc[] = [];
  const labels: ArcLabel[] = [];
  const room = () => arcs.length < ARCHITECTURE_ARCS_MAX;
  const label = (l: ArcLabel) => {
    if (labels.length < LABELS_MAX && !labels.some((x) => x.node === l.node)) labels.push(l);
  };
  const drawCuts = (cycle: ArchitectureCycle, skip: readonly { from: number; to: number }[] = []) => {
    if (!cycle.clear) return;
    cycle.cuts.slice(0, 1).forEach((e) => {
      if (!room() || skip.some((s) => sameEdge(s, e))) return;
      arcs.push(arcBetween(city, e.from, e.to, "use", e.weight, 1, false, C.cut, true));
      label({ node: e.from, text: cutText(city, e), color: C.cut });
    });
  };
  const drawRing = (cycle: ArchitectureCycle) => {
    if (!graph) return drawCuts(cycle);
    const cut = cycle.clear ? cycle.cuts.slice(0, 1) : [];
    for (const p of ringRelations(graph, cycle.members)) {
      if (!room()) break;
      const isCut = cut.some((e) => sameEdge(e, p));
      arcs.push(arcBetween(city, p.from, p.to, p.kind, p.locations, p.edges, p.uncertain, isCut ? C.cut : C.ring, isCut || p.uncertain));
    }
    for (const e of cut) label({ node: e.from, text: cutText(city, e), color: C.cut });
  };

  if (filter.types) {
    if (focusCycle >= 0) drawRing(cycles[focusCycle]!);
    cycles.forEach((cycle, k) => {
      if (k === focusCycle) return;
      const size = cycle.members.length;
      if (size >= KNOT_SIZE) {
        label({ node: mainCity(graph, city, cycle.members), text: m(cycle.clear ? "knotLabel" : "knotLabelNoWeak", { count: size }), color: C.ring });
        drawCuts(cycle);
      } else if (size <= RING_ARCS) drawRing(cycle);
      else drawCuts(cycle);
    });
    if (filter.tests) for (const cycle of r.viaTests) if (cycle.members.length >= KNOT_SIZE) label({ node: mainCity(graph, city, cycle.members), text: m("ringViaTests", { count: cycle.members.length }), color: C.viaTests });
  }

  const marks: LotMark[] = [];
  if (filter.districts) for (const cycle of r.districts.cycles) for (const v of cycle.members) marks.push(frameOf(city, v, C.ring));
  if (filter.cities) {
    for (const cycle of r.cities.cycles) {
      if (cycle.members.length > CITY_RING) {
        label({ node: mainCity(graph, city, cycle.members), text: m("cityCycle", { count: cycle.members.length }), color: C.ring });
        drawCuts(cycle);
        continue;
      }
      for (const v of cycle.members) marks.push(frameOf(city, v, C.ring));
      if (!graph) continue;
      const inside = new Set(cycle.members);
      const cut = cycle.clear ? cycle.cuts.slice(0, 1) : [];
      for (const rel of graph.cities) {
        if (!room()) break;
        if (!inside.has(rel.from) || !inside.has(rel.to)) continue;
        const isCut = cut.some((e) => sameEdge(e, rel));
        arcs.push(arcBetween(city, rel.from, rel.to, "use", rel.locations, rel.edges, false, isCut ? C.cut : C.ring, isCut));
      }
      for (const e of cut) label({ node: e.from, text: cutText(city, e), color: C.cut });
    }
  }

  if (filter.layers && city.layerInfo) {
    const entries = city.layerInfo.layers;
    for (const br of r.layers) {
      br.examples.slice(0, EXAMPLES_PER_PAIR).forEach((e, k) => {
        if (!room()) return;
        arcs.push(arcBetween(city, e.from, e.to, "use", e.weight, 1, false, C.warn));
        if (k === 0) label({ node: e.from, text: `${entries[br.from]?.value ?? "?"} → ${entries[br.to]?.value ?? "?"}`, color: C.warn });
      });
    }
  }
  if (filter.flow) {
    for (const rel of r.cityAgainst.slice(0, FLOW_ARCS)) {
      if (!room()) break;
      arcs.push(arcBetween(city, rel.from, rel.to, "use", rel.locations, rel.edges, false, C.flow));
    }
  }

  const paint: ArchitecturePaint = { ...dayPaint(), mode: "off", daylight: "dusk", states, colors, palette, strongest: true, arcs, labels, marks, truncated: !room() };
  byKey.set(key, paint);
  return paint;
}

// --- words -------------------------------------------------------------------------------------------------------

const notKnownSentence = () => m("notKnown");
const pending = () => m("pending");

const bandsText = (bands: readonly number[]) =>
  bands
    .map((count, band) => (count > 0 ? `${cycleBandText(band)}: ${fmt(count)}` : ""))
    .filter((s) => s)
    .join(" · ");

/**
 * Nothing found at all: no cycle of types, districts or cities, nothing against the layers or the flow, no cycle
 * through tests. The lens then says so in one positive sentence and leaves the city in daylight (a
 * dark city without a single light looked broken).
 */
export function architectureClean(r: ArchitectureState): boolean {
  if (!isReady(r) || !r.available) return false;
  return r.types.cycles.length + r.districts.cycles.length + r.cities.cycles.length + (r.hasLayers ? r.layerTotals.relations : 0) + r.cityAgainst.length + r.viaTests.length === 0;
}

/** "1,234 and 56": the sizes of the knots. */
function sizesText(sizes: readonly number[]): string {
  const list = sizes.map((n) => fmt(n));
  return list.length <= 1 ? (list[0] ?? "") : m("sizesAnd", { list: list.slice(0, -1).join(", "), last: list[list.length - 1]! });
}

/** The layers of a breach, "Domain → Presentation". */
function pairText(city: CityPackage, from: number, to: number): string {
  const e = city.layerInfo?.layers;
  return `${e?.[from]?.value ?? "?"} → ${e?.[to]?.value ?? "?"}`;
}

/** The whole legend for the panel Lenses. */
export function architectureKey(city: CityPackage | null, r: ArchitectureState, filter: ArchitectureFilter = DEFAULT_ARCHITECTURE_FILTER, style: LayerStyle = "auto"): LensKey {
  const title = m("title");
  if (!city || city.stage !== "full" || r === null) return { title, rows: [], notes: [m("waiting")] };
  if (r === "pending") return { title, rows: [], notes: [m("pendingNote")] };
  if (!r.available) return { title, rows: [], notes: [m("daylight", { sentence: capital(notKnownSentence()) })] };
  const C = ARCHITECTURE_COLORS;
  const rows: KeyRow[] = [];
  const hidden = (on: boolean) => (on ? {} : { detail: m("hidden") });
  const small = r.types.cycles.filter((c) => c.members.length < KNOT_SIZE);
  const knots = r.types.cycles.filter((c) => c.members.length >= KNOT_SIZE);
  const smallMembers = small.reduce((s, c) => s + c.members.length, 0);
  // One count of cycles everywhere (chip, legend, key): the knots are some of them.
  rows.push({ swatch: "box", color: C.ring, label: m("typeCycles"), detail: bandsText(r.types.bands) || m("none"), count: r.types.cycles.length, title: m("typeCyclesTitle", { count: small.length, knot: KNOT_SIZE, types: m("typeCount", { count: smallMembers }) }), ...hidden(filter.types) });
  if (knots.length > 0) rows.push({ swatch: "hatch-fill", color: C.knot, label: m("knotsRow"), detail: m("typeCount", { count: knots.reduce((s, c) => s + c.members.length, 0) }), count: knots.length, title: m("knotTitle", { knot: KNOT_SIZE }), ...hidden(filter.types) });
  if (r.types.cycles.some((c) => c.clear)) rows.push({ swatch: "dashed", color: C.cut, label: m("weakest"), detail: m("whereToCut"), explain: true });
  rows.push({ swatch: "frame", color: C.ring, label: m("districtCycles"), detail: bandsText(r.districts.bands) || m("none"), count: r.districts.cycles.length, title: m("districtCyclesTitle"), ...hidden(filter.districts) });
  rows.push({ swatch: "frame", color: C.ring, label: m("cityCycles"), detail: bandsText(r.cities.bands) || m("none"), count: r.cities.cycles.length, title: m("cityCyclesTitle"), ...hidden(filter.cities) });
  if (r.hasLayers) {
    let from = 0;
    let to = 0;
    for (let i = 0; i < r.bits.length; i++) {
      if (r.bits[i]! & ArchitectureBit.AgainstFrom) from++;
      if (r.bits[i]! & ArchitectureBit.AgainstTo) to++;
    }
    rows.push({ swatch: "box", color: C.warn, label: m("higherLayer"), detail: m("relationCount", { count: r.layerTotals.relations }), count: from, title: m("higherLayerTitle"), ...hidden(filter.layers) });
    rows.push({ swatch: "dots", color: C.warnTo, label: m("lowerLayer"), count: to, title: m("lowerLayerTitle"), ...hidden(filter.layers) });
  }
  rows.push({ swatch: "line", color: C.flow, label: m("flowRow"), count: r.cityAgainst.length, title: m("flowRowTitle", { count: FLOW_ARCS }), ...hidden(filter.flow) });
  if (r.viaTests.length > 0) rows.push({ swatch: "box", color: C.viaTests, label: m("viaTestsRow"), count: r.viaTests.length, detail: filter.tests ? m("shown") : m("hidden"), title: m("viaTestsTitle") });

  const notes = [`${capital(architectureSummaryText(r))}.`];
  notes.push(m("directionNote", { percent: Math.round(COUNTER_FLOW_LIMIT * 100) }));
  if (r.hasLayers) {
    const t = r.layerTotals;
    notes.push(m("layersNote", { relations: m("relationCount", { count: t.relations }), certain: t.certain, byProvider: t.byProvider, byNames: t.byNames }));
    // The direction between Infrastructure and Application or Domain, as the server holds it.
    const styleNote = hasInfrastructure(city) ? layerStyleKeyNote(style) : null;
    if (styleNote) notes.push(styleNote);
    for (const inv of r.inversions) notes.push(m("inversion", { upper: String(city.layerInfo?.layers[inv.upper]?.value), lower: String(city.layerInfo?.layers[inv.lower]?.value) }));
  } else notes.push(m("noLayers"));
  notes.push(m("nestedNote"));
  return { title, rows, notes };
}

/** The legend line; a layer direction other than auto stands last, in its short form. */
export function architectureLegendLine(city: CityPackage | null, r: ArchitectureState, style: LayerStyle = "auto"): LegendItem[] {
  if (!city || city.stage !== "full") return [{ swatch: "none", text: m("waitingLine") }];
  if (r === "pending") return [{ swatch: "none", text: pending() }];
  if (!r || !r.available) return [{ swatch: "none", text: notKnownSentence() }];
  const direction = r.hasLayers && hasInfrastructure(city) ? layerStyleLegendItem(style) : null;
  const tail: LegendItem[] = direction ? [{ swatch: "none", text: direction.text, line: direction.line }] : [];
  if (architectureClean(r)) return [{ swatch: "none", text: m("clean") }, ...tail];
  const C = ARCHITECTURE_COLORS;
  const knots = r.types.cycles.filter((c) => c.members.length >= KNOT_SIZE);
  // The same count as the chip: every cycle of types; the knots among them say so.
  const items: LegendItem[] = [{ swatch: "box", color: C.ring, text: m("cyclesCount", { count: r.types.cycles.length }) }];
  if (knots.length > 0) items.push({ swatch: "hatch-fill", color: C.knot, text: m("knotsOfThem", { count: knots.length, sizes: sizesText(knots.map((k) => k.members.length)) }) });
  if (r.districts.cycles.length + r.cities.cycles.length > 0) items.push({ swatch: "frame", color: C.ring, text: m("districtsCities", { districts: r.districts.cycles.length, cities: r.cities.cycles.length }) });
  // Relations against the layers or the flow only where there are any; the chips say "0" for what was checked.
  if (r.hasLayers && r.layerTotals.relations > 0) items.push({ swatch: "box", color: C.warn, text: m("againstLayersCount", { count: r.layerTotals.relations }) });
  if (r.cityAgainst.length > 0) items.push({ swatch: "line", color: C.flow, text: m("againstFlowCount", { count: r.cityAgainst.length }) });
  return [...items, ...tail];
}

export interface ArchitectureChip {
  text: string;
  title: string;
  /** The filter after removing the chip; absent for a chip that only informs. */
  without?: ArchitectureFilter;
}

/**
 * The filter bar: every finding with its count, each one removable (hidden), a hidden one with its way back
 * ("cycles of types hidden ×"); cycles through tests when shown.
 */
export function architectureChips(city: CityPackage | null, r: ArchitectureState, filter: ArchitectureFilter): ArchitectureChip[] {
  if (!city || city.stage !== "full" || r === null) return [];
  if (r === "pending") return [{ text: pending(), title: m("pendingTitle") }];
  if (!r.available) return [{ text: m("relationsNotKnown"), title: capital(notKnownSentence()) }];
  if (architectureClean(r)) return [{ text: m("clean"), title: r.hasLayers ? m("cleanTitle") : m("cleanLayers") }];
  const chips: ArchitectureChip[] = [];
  // A finding of none only informs: there is nothing to hide. A hidden one always has its way back.
  const add = (key: keyof ArchitectureFilter, count: number, shown: string, gone: string, title: string) =>
    chips.push(
      !filter[key]
        ? { text: m("chipHidden", { what: gone }), title: m("chipShow", { what: title }), without: { ...filter, [key]: true } }
        : count === 0
          ? { text: shown, title: m("chipChecked", { what: title }) }
          : { text: shown, title: m("chipHide", { what: title }), without: { ...filter, [key]: false } },
    );
  add("types", r.types.cycles.length, m("typeCyclesChip", { count: r.types.cycles.length }), m("typeCycles"), m("typeCycles"));
  add("districts", r.districts.cycles.length, m("districtsChip", { count: r.districts.cycles.length }), m("districtCycles"), m("districtCycles"));
  add("cities", r.cities.cycles.length, m("citiesChip", { count: r.cities.cycles.length }), m("cityCycles"), m("cityCycles"));
  if (r.hasLayers) add("layers", r.layerTotals.relations, m("againstLayersChip", { count: r.layerTotals.relations }), m("againstLayers"), m("relationsAgainstLayers"));
  add("flow", r.cityAgainst.length, m("againstFlowChip", { count: r.cityAgainst.length }), m("againstFlow"), m("relationsAgainstFlow"));
  if (r.viaTests.length > 0 && filter.tests) chips.push({ text: m("withTestsChip", { count: r.viaTests.length }), title: m("withTestsChipTitle"), without: { ...filter, tests: false } });
  return chips;
}

/** The switches of the panel Lenses. */
export function architectureSwitches(r: ArchitectureState, filter: ArchitectureFilter): { label: string; on: boolean; next: ArchitectureFilter; title: string }[] {
  const ready = isReady(r) && r.available;
  const sw = (key: keyof ArchitectureFilter, label: string, title: string) => ({ label, on: filter[key], next: { ...filter, [key]: !filter[key] }, title });
  const out = [sw("types", m("swTypes"), m("swTypesTitle")), sw("districts", m("swDistricts"), m("swDistrictsTitle")), sw("cities", m("swCities"), m("swCitiesTitle"))];
  if (!ready || r.hasLayers) out.push(sw("layers", m("swLayers"), m("swLayersTitle")));
  out.push(sw("flow", m("swFlow"), m("swFlowTitle")));
  out.push(sw("tests", m("swTests"), m("viaTestsTitle")));
  return out;
}

// --- card and hover ----------------------------------------------------------------------------------------------

function namesText(city: CityPackage, members: readonly number[], max = 5): string {
  const names = members.slice(0, max).map((v) => labelOf(city, v));
  if (members.length <= max) return names.join(", ");
  // German says the rest in the gender of what the cycle is made of.
  const gender = placeGenderDe(city.kind[members[0]!]);
  return m(gender === "n" ? "namesMoreN" : gender === "f" ? "namesMoreF" : "namesMore", { names: names.join(", "), count: members.length - max });
}

const IN_CYCLE = { type: "inTypeCycle", district: "inDistrictCycle", city: "inCityCycle" } as const;

function cycleSentence(city: CityPackage, cycle: ArchitectureCycle, what: keyof typeof IN_CYCLE): string[] {
  const size = cycle.members.length;
  const lines = [
    size >= KNOT_SIZE && cycle.level === "type"
      ? m("inKnot", { count: size, across: cycle.cities > 1 ? m("across", { count: cycle.cities }) : "" })
      : m(IN_CYCLE[what], { count: size, names: namesText(city, cycle.members) }),
  ];
  const weak = cycle.cuts[0];
  if (cycle.clear && weak) lines.push(m("weakestLine", { from: labelOf(city, weak.from), to: labelOf(city, weak.to), count: weak.weight, all: cycle.cutCount > 1 ? m("closingAll", { count: cycle.cutCount }) : "" }));
  else if (cycle.weight > 0) lines.push(m("noWeakPoint", { percent: Math.round((cycle.cutWeight / cycle.weight) * 100) }));
  if (cycle.closedByUncertain) lines.push(m("closedByUncertain"));
  return lines;
}

/** The layers a building depends on against the order, "Presentation". */
function upperLayers(city: CityPackage, r: ArchitectureResult, node: number): string[] {
  const own = classOf(city, "layer", node);
  if (!own) return [];
  return r.layers.filter((b) => b.from === own.index).map((b) => city.layerInfo?.layers[b.to]?.value ?? "?");
}

/** What the card says first in this lens. */
/**
 * The card of a selection of several buildings: when all lie in one cycle of types (a row of the list selects its
 * members), what that cycle is and where to cut it; otherwise nothing.
 */
export function architectureSelectionCard(city: CityPackage | null, r: ArchitectureState, nodes: readonly number[]): string[] | null {
  if (!city || !isReady(r) || !r.available || nodes.length < 2) return null;
  const c = r.types.cycleOf[nodes[0]!] ?? -1;
  if (c < 0 || nodes.some((v) => city.kind[v] !== NodeKind.Building || r.types.cycleOf[v] !== c)) return null;
  return cycleSentence(city, r.types.cycles[c]!, "type");
}

export function architectureCard(city: CityPackage | null, r: ArchitectureState, node: number): string[] | null {
  if (!city || !isReady(r) || !r.available) return null;
  const b = r.bits[node]!;
  const kind = city.kind[node];
  const lines: string[] = [];
  if (kind === NodeKind.Building) {
    const c = r.types.cycleOf[node]!;
    if (b & ArchitectureBit.InCycle && c >= 0) lines.push(...cycleSentence(city, r.types.cycles[c]!, "type"));
    else if (b & ArchitectureBit.ViaTests) {
      const cycle = r.viaTests.find((x) => x.members.includes(node));
      if (cycle) lines.push(m("viaTestsCard", { count: cycle.members.length }));
    }
    if (b & ArchitectureBit.AgainstFrom) {
      const own = classOf(city, "layer", node)?.entry.value ?? m("itsLayer");
      lines.push(m("againstCard", { own, upper: upperLayers(city, r, node).join(", ") || m("aHigherLayer") }));
    }
    if (b & ArchitectureBit.AgainstTo) lines.push(m("lowerCard"));
    if (lines.length === 0) lines.push(m("noFindingType"));
    return lines;
  }
  if (kind === NodeKind.District) {
    const c = r.districts.cycleOf[node]!;
    return c >= 0 ? cycleSentence(city, r.districts.cycles[c]!, "district") : [m("noDistrictCycle")];
  }
  if (kind === NodeKind.City) {
    const c = r.cities.cycleOf[node]!;
    if (c >= 0) lines.push(...cycleSentence(city, r.cities.cycles[c]!, "city"));
    const row = r.byCity.find((x) => x.node === node);
    if (row && row.inCycles > 0) lines.push(m("cityInCycles", { count: row.inCycles }));
    if (row && row.againstLayers > 0) lines.push(m("cityAgainstLayers", { count: row.againstLayers }));
    if (row && row.againstFlow > 0) lines.push(m("cityAgainstFlow", { count: row.againstFlow }));
    return lines.length > 0 ? lines : [m("noFindingHere")];
  }
  return null;
}

/** The sign under the pointer; null where the lens has nothing to say. */
export function architectureHover(city: CityPackage | null, r: ArchitectureState, node: number): string | null {
  if (!city || !isReady(r) || !r.available || city.kind[node] !== NodeKind.Building) return null;
  const b = r.bits[node]!;
  const parts: string[] = [];
  const c = r.types.cycleOf[node]!;
  if (b & ArchitectureBit.InCycle && c >= 0) {
    const size = r.types.cycles[c]!.members.length;
    parts.push(m(size >= KNOT_SIZE ? "knotOf" : "cycleOf", { count: size }));
  } else if (b & ArchitectureBit.ViaTests) parts.push(m("cycleViaTests"));
  if (b & ArchitectureBit.AgainstFrom) parts.push(m("againstLayers"));
  if (b & ArchitectureBit.AgainstTo) parts.push(m("usedAgainst"));
  return parts.length > 0 ? parts.join(" · ") : m("noFinding");
}

// --- list ----------------------------------------------------------------------------------------------------

const LEVEL_WORDS = localTable(() => ({ type: m("levelTypes"), district: m("levelDistricts"), city: m("levelCities") }));
const lists = new WeakMap<ArchitectureResult, Map<string, ListModel>>();

/**
 * The list: every cycle (types, districts, cities, then those through tests when shown), largest first, with the
 * weakest cut; a click selects the members and frames them (beyond `SELECT_MEMBERS_MAX` it frames them only).
 * Under it the pairs of layers against the order and the strongest relations against the flow.
 */
export function architectureList(city: CityPackage | null, r: ArchitectureState, filter: ArchitectureFilter = DEFAULT_ARCHITECTURE_FILTER): ListModel | null {
  if (!city || city.stage !== "full" || r === null) return null;
  if (r === "pending") return { title: capital(pending()), columns: [], rows: [], empty: m("listFollows") };
  if (!r.available) return { title: capital(notKnownSentence()), columns: [], rows: [], empty: m("serverLook") };
  const key = `${JSON.stringify(filter)}|${localeVersion()}`;
  let byKey = lists.get(r);
  if (!byKey) lists.set(r, (byKey = new Map()));
  const known = byKey.get(key);
  if (known) return known;
  const levelOn = (c: ArchitectureCycle, viaTests: boolean) => (viaTests ? filter.tests : c.level === "type" ? filter.types : c.level === "district" ? filter.districts : filter.cities);
  const viaTests = new Set(r.viaTests);
  const rows: ListRow[] = [];
  for (const c of architectureRows(r)) {
    const via = viaTests.has(c);
    if (!levelOn(c, via)) continue;
    const weak = c.cuts[0];
    const first = c.members[0]!;
    rows.push({
      index: c.members.length === 1 ? first : null,
      members: c.members,
      cells: {
        level: via ? m("levelTests") : LEVEL_WORDS[c.level],
        size: c.members.length,
        kind: via ? m("kindViaTests") : c.members.length >= KNOT_SIZE && c.level === "type" ? m("knot") : c.clear ? m("kindDirection") : m("kindNoWeak"),
        cut: c.clear && weak ? `${labelOf(city, weak.from)} → ${labelOf(city, weak.to)}` : "",
        weight: c.clear && weak ? weak.weight : 0,
        members: namesText(city, c.members, 3),
        where: c.cities > 1 ? m("citiesWhere", { count: c.cities }) : placeText(city, first) || labelOf(city, first),
      },
      shown: { weight: c.clear && weak ? m("places", { count: weak.weight }) : "" },
    });
  }
  const sections: NonNullable<ListModel["sections"]> = [];
  if (filter.layers && r.layers.length > 0) {
    sections.push({
      title: m("sectionLayers"),
      columns: [
        { key: "pair", label: m("colLayers") },
        { key: "relations", label: m("colRelations"), numeric: true },
        { key: "types", label: m("colTypes"), numeric: true },
        { key: "origin", label: m("colOrigin") },
        { key: "example", label: m("colStrongest") },
      ],
      rows: r.layers.map((b) => {
        const e = b.examples[0];
        return {
          index: e ? e.from : null,
          cells: {
            pair: pairText(city, b.from, b.to),
            relations: b.relations,
            types: b.types,
            origin: [b.certain ? m("originCertain", { count: b.certain }) : "", b.byProvider ? m("originProvider", { count: b.byProvider }) : "", b.byNames ? m("originNames", { count: b.byNames }) : ""].filter((s) => s).join(", "),
            example: e ? `${labelOf(city, e.from)} → ${labelOf(city, e.to)}` : "",
          },
        };
      }),
    });
  }
  if (filter.flow && r.cityAgainst.length > 0) {
    sections.push({
      title: m("sectionFlow", { count: r.cityAgainst.length }),
      columns: [
        { key: "pair", label: m("colCities") },
        { key: "locations", label: m("colPlaces"), numeric: true },
        { key: "edges", label: m("colRelations"), numeric: true },
      ],
      rows: r.cityAgainst.slice(0, 50).map((rel) => ({ index: rel.from, cells: { pair: `${labelOf(city, rel.from)} → ${labelOf(city, rel.to)}`, locations: rel.locations, edges: rel.edges } })),
    });
  }
  const model: ListModel = {
    title: m("listTitle", { count: rows.length, summary: architectureSummaryText(r) }),
    columns: [
      { key: "level", label: m("colLevel") },
      { key: "size", label: m("colSize"), numeric: true },
      { key: "kind", label: m("colKind") },
      { key: "cut", label: m("colCut") },
      { key: "weight", label: m("colPlaces"), numeric: true },
      { key: "members", label: m("colMembers") },
      { key: "where", label: m("colWhere") },
    ],
    rows,
    sections,
    footer: m("footer", { bands: bandsText(r.types.bands) || m("none"), max: SELECT_MEMBERS_MAX }),
    ...(rows.length === 0 ? { empty: r.types.cycles.length + r.districts.cycles.length + r.cities.cycles.length === 0 ? m("noCycles") : m("filtersHide") } : {}),
  };
  byKey.set(key, model);
  return model;
}
