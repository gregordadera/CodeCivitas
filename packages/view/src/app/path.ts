/**
 * The lens "Path" (scenario C): how do you get from A to B? What happens at X? The answers come from core
 * (`pathOf` in `lens-path.ts`, `gatesOf` in `lens-gates.ts`) over the type relations the package carries, the same
 * functions `look` and `show` use on the server, so window and agent name the same ways. The window computes them
 * itself: a click is answered without a round trip (a few milliseconds at 100,000 types once the graph is built).
 *
 * What the city shows, at dusk:
 * - **No selection: the city gates.** Every gate glows in the colour of its kind (entry point, request, message,
 *   background service, page, framework); where the gates come from is a pattern, as in the lens Layers: the analysis
 *   of use and certain roles solid, roles the provider derived hatched, names dotted (no pattern when all share one
 *   origin, the legend says which). Each city carries signs at its southern edge, its gate, one per kind with the
 *   count ("9 request gates"). Other roots of the analysis (public API, declared, generated) keep the dark shape of
 *   the dusk, tests are dimmed: they are starts for "why is this used?", not gates, and the legend and list name them.
 * - **A way** (`gate`, `between`, the chain of `onward`) is a chain of arcs, one per step, in the colour of the kind
 *   of relation as in the lens Relations; an uncertain step dashed, a dispatch step (an interface to the type that
 *   implements it) dotted in the colour of inheritance. The stations glow and carry their numbers
 *   (`stationNumbers`), everything else is dimmed. Up to three ways: the one in front strong and numbered, the others
 *   quieter; the user switches which one is in front (`PathView.way`, a setting of the view). A hub the way goes round
 *   is hatched and named. Without a way the lens says so and shows the way back when there is one.
 * - **Onward**: what the selection leads to in stages by distance, in the warm colour of "uses" (as the lens Impact
 *   does it the other way round, stage 3 receding when the reach is wide), with the strongest chain numbered and the
 *   direct steps as arcs.
 *
 * No DOM here, tested in Node.
 */

import {
  EDGE_KINDS,
  factsOf,
  GATE_KINDS,
  gatesOf,
  isGateKind,
  NodeKind,
  Flag,
  pathOf,
  ROOT_KINDS_ONLY,
  startAt,
  stationSeconds,
  TOUR_LIMITS,
  type CityPackage,
  type Focus,
  type GateKind,
  type GatesResult,
  type KnownEdgeKind,
  type PathMode,
  type PathResult,
  type PathStep,
  type PathWay,
  type Scene,
  type Start,
  type StartKind,
  type StartWay,
  type Tour,
} from "@codecivitas/core";
import { arcKindColor } from "../render/arc-style.js";
import { NodeState, type ArcLabel, type RenderArc } from "../render/types.js";
import type { KeyRow, LensKey } from "../ui/lens-key.js";
import { KIND_WORDS, type LegendItem, type ListModel, type ListRow } from "../ui/panels.js";
import { labelOf, placeText } from "../ui/places.js";
import { dayPaint } from "./lens-tiers.js";
import type { RelationPaint } from "./relations.js";
import { formatNumber } from "../ui/number.js";
import { capital, localeVersion, localList, localTable, locale, messages } from "../i18n/i18n.js";
import {
  gatesSummaryText,
  START_KIND_TEXT_L as START_KIND_TEXT,
  startKindGender,
  startOriginText,
} from "../i18n/core/gates.js";
import { entryTextL } from "../i18n/core/usage.js";
import { moreTextDe, NOM_M } from "../i18n/core/more-de.js";
import {
  hopsText,
  pathLimits,
  pathSummaryText,
  pathTour,
  startKindWord,
  startKindWordAfterVon,
  stepClause,
  stepOnto,
  stepText,
  wayReasonText,
  withArticle,
} from "../i18n/core/lens-path.js";

const m = messages("lens.path", {
  // signs in the city
  gatesSign: { en: "{count} gates: {kinds}", de: "{count} Tore: {kinds}" },
  signEntry: { en: "entry", de: "Einstieg" },
  signRequest: { en: "request", de: "Anfrage" },
  signMessage: { en: "message", de: "Nachricht" },
  signBackground: { en: "background", de: "Hintergrund" },
  signPage: { en: "view", de: "Ansicht" },
  signFramework: { en: "framework", de: "Framework" },
  entryLabel: { en: "{name} · entry point", de: "{name} · Einstiegspunkt" },
  roundHubSign: { en: "↷ round the hub {name}", de: "↷ um den Hub {name}" },
  // words of look
  limitedNone: {
    en: "No way found within the search limit. The shortest walks come back to a type they passed, which is no way; a longer way that passes each type once may exist.",
    de: "Innerhalb der Suchgrenze wurde kein Weg gefunden. Die kürzesten Wege kommen zu einem Typ zurück, an dem sie schon waren, und sind damit kein Weg; einen längeren Weg, der jeden Typ nur einmal berührt, kann es geben.",
  },
  limitedSome: {
    en: "The search stopped at its limit (many walks here come back to a type they passed, which is no way): a shorter or better way may exist.",
    de: "Die Suche hielt an ihrer Grenze an (viele Wege kommen hier zu einem Typ zurück, an dem sie schon waren, und sind damit kein Weg): Einen kürzeren oder besseren Weg kann es geben.",
  },
  notKnown: {
    en: "the type relations are not in this city package (an older layout); the server's look still knows them",
    de: "die Typbeziehungen sind nicht in diesem Stadtpaket (ein älteres Layout); der Server kennt sie über look noch",
  },
  // questions
  qGate: { en: "From the gates", de: "Von den Toren" },
  qGateTitle: { en: "The way from the nearest gate (entry point) to the selection: why is it used?", de: "Der Weg vom nächsten Tor (Einstiegspunkt) zur Auswahl: Warum wird sie benutzt?" },
  qBetween: { en: "Between two", de: "Zwischen zwei" },
  qBetweenTitle: { en: "The way from the first selected type to the second", de: "Der Weg vom ersten ausgewählten Typ zum zweiten" },
  qOnward: { en: "Onward", de: "Weiter" },
  qOnwardTitle: { en: "What the selection leads to: stages by distance, the strongest chain, the direct steps", de: "Wohin die Auswahl führt: Stufen nach Entfernung, die stärkste Kette, die direkten Schritte" },
  waiting: { en: "Waiting for the buildings", de: "Warte auf die Gebäude" },
  waitingDot: { en: "Waiting for the buildings.", de: "Warte auf die Gebäude." },
  waitingLine: { en: "waiting for the buildings", de: "warte auf die Gebäude" },
  start: { en: "start", de: "Start" },
  // legend
  keyTitle: { en: "Path · how a call gets from A to B", de: "Pfad · wie ein Aufruf von A nach B kommt" },
  notInCity: { en: "Not in the city: {list}.", de: "Nicht in der Stadt: {list}." },
  notInCityTitle: { en: "Not in the city: {list}", de: "Nicht in der Stadt: {list}" },
  notInCityLine: { en: "not in the city: {list}", de: "nicht in der Stadt: {list}" },
  notInCityChip: { en: "not in the city", de: "nicht in der Stadt" },
  daylight: { en: "{sentence}. The city stays in daylight.", de: "{sentence}. Die Stadt bleibt im Tageslicht." },
  selection: { en: "selection", de: "Auswahl" },
  selectionTitle: { en: "The selected types, and all types of a selected district or city", de: "Die ausgewählten Typen und alle Typen eines ausgewählten Viertels oder einer ausgewählten Stadt" },
  direct: { en: "direct", de: "direkt" },
  distance2: { en: "distance 2", de: "Entfernung 2" },
  distance3: { en: "distance 3 or more", de: "Entfernung 3 und mehr" },
  receding: { en: "receding", de: "tritt zurück" },
  directTitle: { en: "Types the selection uses itself", de: "Typen, die die Auswahl selbst benutzt" },
  throughTitle: { en: "Types it reaches through others", de: "Typen, die sie über andere erreicht" },
  tests: { en: "tests", de: "Tests" },
  dotted: { en: "dotted", de: "gepunktet" },
  testsTitle: { en: "Types in test projects the selection leads to", de: "Typen in Testprojekten, zu denen die Auswahl führt" },
  chain: { en: "strongest chain", de: "stärkste Kette" },
  numbered: { en: "numbered", de: "nummeriert" },
  chainTitle: { en: "At each station the strongest step to a type not yet on it", de: "An jeder Station der stärkste Schritt zu einem Typ, der noch nicht auf ihr liegt" },
  wideNote: {
    en: "A wide reach: {percent} % of the solution, so distance 3 or more recedes into the dusk. The direct steps and the strongest chain are what it does first.",
    de: "Eine weite Reichweite: {percent} % der Solution, darum tritt Entfernung 3 und mehr in die Dämmerung zurück. Die direkten Schritte und die stärkste Kette zeigen, was sie zuerst tut.",
  },
  directNote: { en: "Direct, strongest first: {list}.", de: "Direkt, die stärksten zuerst: {list}." },
  directNoteMore: { en: "Direct, strongest first: {list}; and {count} more.", de: moreTextDe("Direkt, die stärksten zuerst: {list}; und {count} {weitere}.", NOM_M) },
  directItem: { en: "{step} {name}", de: "{name} ({step})" },
  uncertainNote: { en: "{count} only through relations the provider marks uncertain.", de: "{count} nur über Beziehungen, die das Analysewerkzeug als unsicher markiert." },
  theWayBack: { en: "the way back", de: "der Rückweg" },
  fromName: { en: "from {name}", de: "von {name}" },
  wayN: { en: "way {n}", de: "Weg {n}" },
  frontTitle: { en: "The way in front: numbered stations, strong arcs", de: "Der Weg vorn: nummerierte Stationen, kräftige Bögen" },
  otherTitle: { en: "Another way: quieter; the chips switch which one is in front", de: "Ein anderer Weg: leiser; die Chips wählen, welcher vorn ist" },
  selfNote: { en: "It is itself {article} ({origin}: {what}).", de: "Er ist selbst {article} ({origin}: {what})." },
  gatesOf: { en: { one: "{count} gate", other: "{count} gates" }, de: { one: "{count} Tor", other: "{count} Toren" } },
  gateCount: { en: { one: "{count} gate", other: "{count} gates" }, de: { one: "{count} Tor", other: "{count} Tore" } },
  cityCountIn: { en: { one: "{count} city", other: "{count} cities" }, de: { one: "{count} Stadt", other: "{count} Städten" } },
  otherRoots: { en: { one: "{count} other root", other: "{count} other roots" }, de: { one: "{count} andere Wurzel", other: "{count} andere Wurzeln" } },
  testCount: { en: { one: "{count} test", other: "{count} tests" }, de: { one: "{count} Test", other: "{count} Tests" } },
  typeCount: { en: { one: "{count} type", other: "{count} types" }, de: { one: "{count} Typ", other: "{count} Typen" } },
  reachedNote: {
    en: { one: "{count} of {of} reaches it over type relations{roots}{tests}.", other: "{count} of {of} reach it over type relations{roots}{tests}." },
    de: { one: "{count} von {of} erreicht ihn über Typbeziehungen{roots}{tests}.", other: "{count} von {of} erreichen ihn über Typbeziehungen{roots}{tests}." },
  },
  andRoots: { en: ", and {roots}", de: ", und {roots}" },
  noGateNote: { en: "No gate reaches it{roots}{tests}.", de: "Kein Tor erreicht ihn{roots}{tests}." },
  rootsDo: { en: "; {roots} do", de: "; {roots} schon" },
  noForward: { en: "No way forward over type relations; the way in the other direction is drawn in a cool tone.", de: "Kein Weg vorwärts über Typbeziehungen; der Weg in die Gegenrichtung ist in einem kühlen Ton gezeichnet." },
  noEither: {
    en: "No way in either direction over type relations: callers from outside, reflection by name or configuration are not in the model.",
    de: "In keiner Richtung ein Weg über Typbeziehungen: Aufrufer von außen, Reflection über Namen oder Konfiguration sind nicht im Modell.",
  },
  equalCount: { en: "{count} ways of the same length; up to three are drawn, the best by kind of step first.", de: "{count} gleich lange Wege; bis zu drei sind gezeichnet, die besten nach Art des Schritts zuerst." },
  equalMany: { en: "Very many ways of the same length; up to three are drawn, the best by kind of step first.", de: "Sehr viele gleich lange Wege; bis zu drei sind gezeichnet, die besten nach Art des Schritts zuerst." },
  aroundNote: {
    en: "The shortest way runs through {name}, a hub that nearly everything uses and that uses a lot itself: it explains little, so the way goes round it (hatched).",
    de: "Der kürzeste Weg führt durch {name}, einen Hub, den fast alles benutzt und der selbst viel benutzt: Er erklärt wenig, darum geht der Weg um ihn herum (schraffiert).",
  },
  stepExample: { en: "\"{clause}\"", de: "„{clause}“" },
  dispatch: { en: "dispatch", de: "Dispatch" },
  dispatchDetail: { en: "from an interface or base type to a type that implements it, dotted", de: "von einem Interface oder Basistyp zu einem Typ, der es implementiert, gepunktet" },
  uncertainStep: { en: "uncertain step", de: "unsicherer Schritt" },
  uncertainDetail: { en: "reflection, dynamic calls, injection the provider could not resolve", de: "Reflection, dynamische Aufrufe, Injektion, die das Analysewerkzeug nicht auflösen konnte" },
  onlyKinds: { en: "Only {kinds} (and dispatch): the kinds of the focus.", de: "Nur {kinds} (und Dispatch): die Arten des Fokus." },
  // legend of the gates
  gatesTitle: { en: "Path · the city gates", de: "Pfad · die Stadttore" },
  otherRootsWord: { en: "other roots", de: "andere Wurzeln" },
  rootsTitle: { en: "Roots of the analysis of use that are no gates: starts for \"why is this used?\", the dark shape of the dusk", de: "Wurzeln der Nutzungsanalyse, die keine Tore sind: Starts für „Warum wird das benutzt?“, die dunkle Form der Dämmerung" },
  ownStarts: { en: "starts of their own, dimmed", de: "eigene Starts, gedimmt" },
  testStartsTitle: { en: "Types in test projects: they start tests, no gate leads to them", de: "Typen in Testprojekten: Sie starten Tests, kein Tor führt zu ihnen" },
  solid: { en: "solid", de: "voll" },
  solidDetail: { en: "from the analysis of use or a certain role", de: "aus der Nutzungsanalyse oder einer sicheren Rolle" },
  hatched: { en: "hatched", de: "schraffiert" },
  hatchedDetail: { en: "a role the provider derived", de: "eine vom Analysewerkzeug abgeleitete Rolle" },
  dottedDetail: { en: "from the name of the type, a rule of CodeCivitas", de: "aus dem Namen des Typs, eine Regel von CodeCivitas" },
  allGatesUsage: { en: "All gates come from the analysis of use, so they carry no pattern.", de: "Alle Tore stammen aus der Nutzungsanalyse, darum tragen sie kein Muster." },
  allGatesCertain: { en: "All gates come from certain roles, so they carry no pattern.", de: "Alle Tore stammen aus sicheren Rollen, darum tragen sie kein Muster." },
  allGatesDerived: { en: "All gates come from roles the provider derived, so they carry no pattern.", de: "Alle Tore stammen aus Rollen, die das Analysewerkzeug abgeleitet hat, darum tragen sie kein Muster." },
  allGatesNames: { en: "All gates come from names (a rule of CodeCivitas), so they carry no pattern.", de: "Alle Tore stammen aus Namen (eine Regel von CodeCivitas), darum tragen sie kein Muster." },
  notJudged: { en: "Cities the analysis of use did not judge show their gates from roles and names.", de: "Städte, die die Nutzungsanalyse nicht beurteilt hat, zeigen ihre Tore aus Rollen und Namen." },
  gatesHow: {
    en: "Each city carries its gates as signs at its southern edge, one per kind. Select one type for the way from its nearest gate (why it is used), two for the way between them; Onward shows what one leads to.",
    de: "Jede Stadt trägt ihre Tore als Schilder an ihrem Südrand, eines je Art. Wähle einen Typ für den Weg von seinem nächsten Tor (warum er benutzt wird), zwei für den Weg zwischen ihnen; Weiter zeigt, wohin einer führt.",
  },
  // legend line
  noGatesKnownModel: { en: "no gates known in this model", de: "in diesem Modell keine Tore bekannt" },
  otherRootsCount: { en: "other roots {count}", de: "andere Wurzeln {count}" },
  directCount: { en: "direct {count}", de: "direkt {count}" },
  distance2Count: { en: "distance 2 {count}", de: "Entfernung 2 {count}" },
  distance3Count: { en: "3 or more {count}", de: "3 und mehr {count}" },
  distance3Receding: { en: "3 or more {count} (receding)", de: "3 und mehr {count} (tritt zurück)" },
  chainNumbered: { en: "strongest chain, numbered", de: "stärkste Kette, nummeriert" },
  wayBackStations: { en: "way back 1–{count}", de: "Rückweg 1–{count}" },
  stations: { en: "stations 1–{count}", de: "Stationen 1–{count}" },
  otherWays: { en: { one: "{count} other way", other: "{count} other ways" }, de: { one: "{count} anderer Weg", other: "{count} andere Wege" } },
  uncertain: { en: "uncertain", de: "unsicher" },
  approximation: { en: "an approximation over type relations", de: "eine Näherung über Typbeziehungen" },
  // filter bar
  question: { en: "Question", de: "Frage" },
  ctrlClick: { en: "{title}: Ctrl+click a second type", de: "{title}: zweiten Typ mit Strg+Klick wählen" },
  way: { en: "Way", de: "Weg" },
  fromKindM: { en: "from the {kind} {name}", de: "vom {kind} {name}" },
  fromKindF: { en: "from the {kind} {name}", de: "von der {kind} {name}" },
  wayBackFrom: { en: "the way back from {name}", de: "der Rückweg von {name}" },
  wayTitle: { en: "Way {n}: {from}, {hops}", de: "Weg {n}: {from}, {hops}" },
  wayTitleRound: { en: "Way {n}: {from}, {hops}, round a hub", de: "Weg {n}: {from}, {hops}, um einen Hub herum" },
  noGatesKnown: { en: "no gates known", de: "keine Tore bekannt" },
  gatesInCities: { en: "{gates} in {cities}", de: "{gates} in {cities}" },
  selectType: { en: "Select a type: the way from its nearest gate", de: "Wähle einen Typ: der Weg von seinem nächsten Tor" },
  selectTypeTitle: { en: "One type: why is it used (the way from the nearest gate). Two types: the way between them.", de: "Ein Typ: Warum wird er benutzt (der Weg vom nächsten Tor)? Zwei Typen: der Weg zwischen ihnen." },
  chipFrom: { en: "from {name}", de: "von {name}" },
  chipTo: { en: "to {name}", de: "nach {name}" },
  removeTitle: { en: "Remove from the selection", de: "Aus der Auswahl entfernen" },
  relationsNotKnown: { en: "relations not known", de: "Beziehungen nicht bekannt" },
  reachChip: { en: { one: "{count} of {of} reaches it", other: "{count} of {of} reach it" }, de: { one: "{count} von {of} erreicht ihn", other: "{count} von {of} erreichen ihn" } },
  reachTitle: { en: "How many gates reach it over type relations at all: the answer to \"why is it used?\"", de: "Wie viele Tore ihn über Typbeziehungen überhaupt erreichen: die Antwort auf „Warum wird er benutzt?“" },
  onlyChip: { en: "only {kinds}", de: "nur {kinds}" },
  allKinds: { en: "All kinds of relations", de: "Alle Arten von Beziehungen" },
  walk: { en: "▶ Walk this path", de: "▶ Diesen Pfad abgehen" },
  walkTitle: { en: "A tour along the way in front, station by station (in this window)", de: "Eine Tour entlang des Wegs vorn, Station für Station (in diesem Fenster)" },
  // short answers
  selectSecond: { en: "select a second type", de: "wähle einen zweiten Typ" },
  shareType: { en: "the two share a type", de: "die beiden teilen sich einen Typ" },
  noneInLimit: { en: "none found within the search limit", de: "keiner innerhalb der Suchgrenze gefunden" },
  noWayBack: { en: "no way · back in {hops}", de: "kein Weg · zurück: {hops}" },
  noWayEither: { en: "no way in either direction", de: "kein Weg, in keiner Richtung" },
  hopsRound: { en: "{hops} round a hub", de: "{hops} um einen Hub herum" },
  hopsEqual: { en: "{hops}, {count} as short", de: "{hops}, {count} gleich kurze" },
  hopsEqualMany: { en: "{hops}, very many as short", de: "{hops}, sehr viele gleich kurze" },
  limitReached: { en: "{text} · search limit reached", de: "{text} · Suchgrenze erreicht" },
  aTest: { en: "a test: no gate leads to tests", de: "ein Test: kein Tor führt zu Tests" },
  hopsFrom: { en: "{hops} from {name}", de: "{hops} von {name}" },
  itself: { en: "itself {article}", de: "selbst {article}" },
  noGateFromM: { en: "no gate · {hops} from a {kind}", de: "kein Tor · {hops} von einem {kind}" },
  noGateFromF: { en: "no gate · {hops} from a {kind}", de: "kein Tor · {hops} von einer {kind}" },
  onlyTests: { en: "no gate, only tests", de: "kein Tor, nur Tests" },
  noGateReaches: { en: "no gate reaches it", de: "kein Tor erreicht ihn" },
  leadsNowhere: { en: "leads to no other type", de: "führt zu keinem anderen Typ" },
  leadsTo: { en: "leads to {types}", de: "führt zu {types}" },
  leadsToTests: { en: "leads to {types}, {tests}", de: "führt zu {types}, {tests}" },
  // hover and card
  hoverNoGate: { en: "{kind}, no gate · {origin}", de: "{kind}, kein Tor · {origin}" },
  hoverTest: { en: "test: a start of its own", de: "Test: ein eigener Start" },
  hoverStation: { en: "station {i} of {n}", de: "Station {i} von {n}" },
  hoverStationWay: { en: "station {i} of {n} (way {k})", de: "Station {i} von {n} (Weg {k})" },
  notReached: { en: "not reached", de: "nicht erreicht" },
  distanceN: { en: "distance {d}", de: "Entfernung {d}" },
  notOnWay: { en: "not on the way", de: "nicht auf dem Weg" },
  notGateStart: { en: "{origin}. A start for \"why is this used?\", not a gate.", de: "{origin}. Ein Start für „Warum wird das benutzt?“, kein Tor." },
  cardTest: { en: "A test: tests are starts of their own, no gate leads to them.", de: "Ein Test: Tests sind eigene Starts, kein Tor führt zu ihnen." },
  cardEntry: { en: "The analysis of use names its kind of entry: {entry}.", de: "Die Nutzungsanalyse nennt seine Art des Einstiegs: {entry}." },
  notAGate: { en: "Not a gate.", de: "Kein Tor." },
  noGatesCity: { en: "No gates in this city.", de: "Keine Tore in dieser Stadt." },
  fromUsage: { en: "From the analysis of use.", de: "Aus der Nutzungsanalyse." },
  fromRoles: { en: "From roles and names: the analysis of use did not judge this city.", de: "Aus Rollen und Namen: Die Nutzungsanalyse hat diese Stadt nicht beurteilt." },
  cardStation: { en: "Station {i} of {n}", de: "Station {i} von {n}" },
  cardStationOfWay: { en: "Station {i} of {n} of way {k}", de: "Station {i} von {n} auf Weg {k}" },
  stepIt: { en: "{before} {step} it", de: "{before} {step} ihn" },
  cardUncertain: { en: "The provider marks this step as uncertain (reflection, dynamic calls, unresolved injection).", de: "Das Analysewerkzeug markiert diesen Schritt als unsicher (Reflection, dynamische Aufrufe, nicht aufgelöste Injektion)." },
  cardDispatch: {
    en: "A dispatch step: the station before is an interface or a base type, this one implements it; which one runs is decided at run time.",
    de: "Ein Dispatch-Schritt: Die Station davor ist ein Interface oder ein Basistyp, diese implementiert es; welche läuft, entscheidet sich zur Laufzeit.",
  },
  cardNotReached: { en: "Not reached: the selection does not lead here over type relations.", de: "Nicht erreicht: Die Auswahl führt über Typbeziehungen nicht hierher." },
  cardDirect: { en: "The selection uses it directly.", de: "Die Auswahl benutzt ihn direkt." },
  cardReaches: { en: "The selection reaches it in {hops}.", de: "Die Auswahl erreicht ihn in {hops}." },
  cardNotOnWay: { en: "Not on the way.", de: "Nicht auf dem Weg." },
  // list
  colName: { en: "Name", de: "Name" },
  colStep: { en: "Step", de: "Schritt" },
  colPlaces: { en: "Places", de: "Stellen" },
  colWhere: { en: "Where", de: "Wo" },
  colCity: { en: "City", de: "Stadt" },
  colGates: { en: "Gates", de: "Tore" },
  colKinds: { en: "Kinds", de: "Arten" },
  colOtherRoots: { en: "Other roots", de: "Andere Wurzeln" },
  colFrom: { en: "From", de: "Herkunft" },
  colKind: { en: "Kind", de: "Art" },
  colDistance: { en: "Distance", de: "Entfernung" },
  colTest: { en: "Test", de: "Test" },
  cityGates: { en: "City gates", de: "Stadttore" },
  noRoots: { en: "The analysis of use names no roots.", de: "Die Nutzungsanalyse nennt keine Wurzeln." },
  noRootsTopLevel: {
    en: { one: "No type carries a gate; the analysis of use counts {count} entry point without a type (top-level statements).", other: "No type carries a gate; the analysis of use counts {count} entry points without a type (top-level statements)." },
    de: { one: "Kein Typ trägt ein Tor; die Nutzungsanalyse zählt {count} Einstiegspunkt ohne Typ (Top-Level-Anweisungen).", other: "Kein Typ trägt ein Tor; die Nutzungsanalyse zählt {count} Einstiegspunkte ohne Typ (Top-Level-Anweisungen)." },
  },
  entered: { en: "started by the top-level statements", de: "von den Top-Level-Anweisungen gestartet" },
  enteredSelf: { en: "The top-level statements most likely start it.", de: "Höchstwahrscheinlich starten ihn die Top-Level-Anweisungen." },
  enteredFrom: { en: "from {name}, which the top-level statements most likely start", de: "von {name}, den höchstwahrscheinlich die Top-Level-Anweisungen starten" },
  enteredHead: { en: "From {name} (started by the top-level statements)", de: "Von {name} (von den Top-Level-Anweisungen gestartet)" },
  walkEntered: { en: "From {first}, started by the top-level statements, to {last}", de: "Von {first}, von den Top-Level-Anweisungen gestartet, nach {last}" },
  noRoleOrName: { en: "No role or name of an entry point in this model.", de: "In diesem Modell keine Rolle und kein Name eines Einstiegspunkts." },
  gatesPerCity: { en: "Gates per city", de: "Tore je Stadt" },
  basisUsage: { en: "analysis of use", de: "Nutzungsanalyse" },
  basisRoles: { en: "roles and names", de: "Rollen und Namen" },
  otherRootsSection: { en: "Other roots (no gates) · {count}", de: "Andere Wurzeln (keine Tore) · {count}" },
  gatesFooter: {
    en: { one: "{count} test type starts tests: starts of their own, not listed · a click selects the gate", other: "{count} test types start tests: starts of their own, not listed · a click selects the gate" },
    de: { one: "{count} Testtyp startet Tests: eigene Starts, nicht aufgeführt · ein Klick wählt das Tor", other: "{count} Testtypen starten Tests: eigene Starts, nicht aufgeführt · ein Klick wählt das Tor" },
  },
  path: { en: "Path", de: "Pfad" },
  serverGives: { en: "The server's look still gives the ways.", de: "Der Server nennt die Wege über look noch." },
  dependsOnNone: { en: "It depends on no other type of the solution.", de: "Er hängt von keinem anderen Typ der Solution ab." },
  directSection: { en: "Direct, strongest step first", de: "Direkt, stärkster Schritt zuerst" },
  testCell: { en: "test", de: "Test" },
  oneDirect: { en: "1 · direct", de: "1 · direkt" },
  reachedFirst: { en: "Reached, nearest first · the first {max} of {count}", de: "Erreicht, die nächsten zuerst · die ersten {max} von {count}" },
  reachedAll: { en: "Reached, nearest first · {count}", de: "Erreicht, die nächsten zuerst · {count}" },
  chainTitleList: { en: "{sentence} · the strongest chain", de: "{sentence} · die stärkste Kette" },
  onwardFooter: { en: "A click flies to the type and keeps the selection · an approximation over type relations", de: "Ein Klick fliegt zum Typ und behält die Auswahl · eine Näherung über Typbeziehungen" },
  selectSecondList: { en: "Select a second type (Ctrl+click): the way leads from the first to the second.", de: "Wähle einen zweiten Typ (Strg+Klick): Der Weg führt vom ersten zum zweiten." },
  wayHead: { en: "Way {n}", de: "Weg {n}" },
  wayHeadFrom: { en: "Way {n} from {name}", de: "Weg {n} von {name}" },
  theWayBackHead: { en: "The way back", de: "Der Rückweg" },
  fromNameKind: { en: "From {name} ({kind})", de: "Von {name} ({kind})" },
  wayFooter: { en: "{sentence} · a click flies to the station and keeps the way · an approximation over type relations", de: "{sentence} · ein Klick fliegt zur Station und behält den Weg · eine Näherung über Typbeziehungen" },
  // walk this path
  walkOnward: { en: "Onward from {first}", de: "Weiter ab {first}" },
  walkBack: { en: "The way back from {first} to {last}", de: "Der Rückweg von {first} nach {last}" },
  walkFromKindM: { en: "From the {kind} {first} to {last}", de: "Vom {kind} {first} nach {last}" },
  walkFromKindF: { en: "From the {kind} {first} to {last}", de: "Von der {kind} {first} nach {last}" },
  walkFrom: { en: "From {first} to {last}", de: "Von {first} nach {last}" },
  walkSummary: { en: "Its documentation: {summary}", de: "Seine Dokumentation: {summary}" },
});

const fmt = (n: number) => formatNumber(n);

// --- colours -----------------------------------------------------------------------------------------------------

/**
 * Colours of the lens on the dark ground of the dusk. The six kinds of gates differ in hue and lightness and stay
 * apart for red-green and blue-yellow colour blindness (`test/lens-path-view.test.ts`); their words go with them
 * everywhere (signs, legend, list, hover), so colour is never the only carrier.
 */
export const PATH_COLORS = {
  gates: {
    entry: "#f0e442",
    request: "#56b4e9",
    message: "#e69f00",
    background: "#1f9e89",
    page: "#cc79a7",
    framework: "#e8ecf2",
  } as Readonly<Record<GateKind, string>>,
  /** The stations of the way in front: a warm white, the way itself. */
  station: "#fff3d1",
  /** The stations of the other ways: quieter. */
  quiet: "#a3967a",
  /** The way back, when there is none forward: a cool tone, so it does not read as the way asked for. */
  back: "#9fc3e6",
  /** A hub the way goes round: grey, hatched. */
  hub: "#8c96a3",
  /** The types of a selected district or city at either end of a way: the dark shape in a cool grey. */
  area: "#6f7d8f",
  /** Onward: the selection, then the stages 1, 2, 3 or more, in the warm hue of "uses", lighter the nearer. */
  onward: ["#fff1dc", "#ffb454", "#d98a2b", "#8a6233"],
  /** Tests reached onward: lilac, dotted, as in the lens Impact. */
  tests: "#a57ad6",
  /** Other roots of the analysis: no gates, the quiet shape of the dusk. */
  root: "#6c7684",
} as const;

/** Signs of gates per city at most, and names of entry points. */
const GATE_CITY_SIGNS = 16;
const ENTRY_NAMES = 6;
/** Labels at most, as in the lens Architecture. */
const LABELS_MAX = 40;
/** Direct steps of `onward` named besides the chain. */
const DIRECT_NAMED = 3;
/** Names on a station sign are cut to this many characters (the full name is in the hover, the card and the list). */
const STATION_NAME_MAX = 22;
/** Arcs of the ways that are not in front: this much of their strength. */
const QUIET_OPACITY = 0.3;
/** Reached types listed by `onward`, nearest first. */
const ONWARD_ROWS_MAX = 5000;

// --- the question and its answer --------------------------------------------------------------------------------

/** What the user switches in the lens without changing the scene: which way is in front, which station a walk shows. */
export interface PathView {
  /** Index into `shownWays`; clamped to the ways there are. */
  way: number;
  /** The station a walk along the way shows now (`pathWalkTour`), or null. */
  station: number | null;
}

export const DEFAULT_PATH_VIEW: PathView = Object.freeze({ way: 0, station: null }) as PathView;

/** The kinds of the focus that count for the lens; null = all. */
export function pathKinds(kinds: readonly KnownEdgeKind[] | null | undefined): KnownEdgeKind[] | null {
  return kinds && kinds.length > 0 && kinds.length < EDGE_KINDS.length ? EDGE_KINDS.filter((k) => kinds.includes(k)) : null;
}

const results = new WeakMap<CityPackage, Map<string, PathResult>>();
/** Results kept per package: going back and forth between a few questions costs nothing. */
const KEPT = 8;

/** The answer of the lens for a selection, question and kinds, computed once per package (the last few are kept). */
export function pathFor(city: CityPackage | null, select: readonly string[], mode: PathMode | null | undefined, kinds: readonly KnownEdgeKind[] | null | undefined): PathResult | null {
  if (!city || city.stage !== "full") return null;
  const k = pathKinds(kinds);
  const key = `${select.join("\u0000")}|${mode ?? ""}|${k ? k.join(",") : "all"}`;
  let byKey = results.get(city);
  if (!byKey) results.set(city, (byKey = new Map()));
  const known = byKey.get(key);
  if (known) {
    byKey.delete(key);
    byKey.set(key, known);
    return known;
  }
  const r = pathOf(city, select, mode, { kinds: k });
  byKey.set(key, r);
  if (byKey.size > KEPT) byKey.delete(byKey.keys().next().value!);
  return r;
}

/**
 * A way the lens draws: what it is, and for a way from a start the start. `entered`: from a type the top-level
 * statements most likely start (`GateResult.entered`, kind `entry`, no start of its own).
 */
export interface ShownWay {
  way: PathWay;
  /** `way` between two types; `back` the way the other round; `gate`, `root`, `test` from a start; `chain` of onward. */
  role: "way" | "back" | "gate" | "entered" | "root" | "test" | "chain";
  start: StartWay | null;
}

const shownCache = new WeakMap<PathResult, ShownWay[]>();

/** The ways of an answer, best first: those the user can switch between. */
export function shownWays(r: PathResult | null): ShownWay[] {
  if (!r || r.mode === "gates") return [];
  const known = shownCache.get(r);
  if (known) return known;
  let out: ShownWay[] = [];
  if (r.mode === "between") out = r.ways.length > 0 ? r.ways.map((way) => ({ way, role: "way", start: null })) : r.back ? [{ way: r.back, role: "back", start: null }] : [];
  else if (r.mode === "gate") {
    const entered = r.entered ?? [];
    const list: [StartWay[], ShownWay["role"]] = r.gates.length > 0 ? [r.gates, "gate"] : entered.length > 0 ? [entered, "entered"] : r.roots.length > 0 ? [r.roots, "root"] : [r.tests, "test"];
    out = list[0].map((s) => ({ way: s.way, role: list[1], start: s }));
  } else if (r.chain.hops > 0) out = [{ way: r.chain, role: "chain", start: null }];
  shownCache.set(r, out);
  return out;
}

/** The way in front: the one the view chose, if there is one. */
export function frontIndex(r: PathResult | null, view: PathView): number {
  const n = shownWays(r).length;
  return n === 0 ? -1 : Math.max(0, Math.min(n - 1, view.way));
}

/**
 * What the key F frames in this lens: every station of the way in front (for `between`, `gate` and the chain of
 * `onward`), or null without a way of two stations or more (the gates, no way): then F frames the selection as
 * everywhere.
 */
export function pathFrameNodes(r: PathResult | null, view: PathView): number[] | null {
  const front = frontIndex(r, view);
  if (front < 0) return null;
  const stations = shownWays(r)[front]!.way.stations;
  return stations.length >= 2 ? [...new Set(stations.map((s) => s.node))] : null;
}

// --- the city ----------------------------------------------------------------------------------------------------

const idOf = (city: CityPackage, v: number) => city.strings[city.idRef[v]!]!;
const cut = (s: string, max = STATION_NAME_MAX) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** How an arc of a step looks: the kind of relation as colour (dispatch in the colour of inheritance, dotted). */
function stepArc(city: CityPackage, from: number, to: number, step: PathStep, front: boolean): RenderArc {
  const dispatch = step.kind === "dispatch";
  const kind: KnownEdgeKind = step.kind === "dispatch" ? "inherit" : step.kind;
  const arc: RenderArc = {
    from,
    to,
    arc: { from: idOf(city, from), to: idOf(city, to), kind, count: Math.max(1, step.locations), edges: 1, uncertain: step.uncertain && !dispatch, distance: front ? 1 : 2 },
    color: arcKindColor(kind),
  };
  if (dispatch) arc.pattern = "dotted";
  if (!front) arc.opacity = QUIET_OPACITY;
  return arc;
}

/** "3 · InvoiceService"; the station a walk shows now gets "▶". */
export function stationSign(city: CityPackage, way: PathWay, i: number, walking: boolean): string {
  const name = cut(labelOf(city, way.stations[i]!.node));
  return `${walking ? "▶ " : ""}${i + 1} · ${name}`;
}

/** Where the sign of a city's gates stands: in the middle of its southern edge (the front of the city). */
export function gateSignAt(city: CityPackage, node: number): { x: number; z: number } {
  const o = node * 4;
  return { x: city.lot[o]! + city.lot[o + 2]! / 2, z: city.lot[o + 1]! + city.lot[o + 3]! + 1.5 };
}

/** The pattern of a gate by its origin: certain solid, derived by the provider hatched, from names dotted. */
export type GatePattern = "solid" | "hatch" | "dots";
export function gatePattern(s: Pick<Start, "source" | "certain">): GatePattern {
  if (s.source === "name") return "dots";
  if (s.source === "role" && !s.certain) return "hatch";
  return "solid";
}

/** The patterns the gates of a package use; a single one is shown as no pattern at all (the legend says which). */
export function gatePatterns(g: GatesResult): Set<GatePattern> {
  const out = new Set<GatePattern>();
  for (const s of g.starts) if (isGateKind(s.kind)) out.add(gatePattern(s));
  return out;
}

/** The kinds in a sign of several: "28 gates: 22 request, 5 message, 1 entry". */
const SIGN_WORD: Record<GateKind, string> = localTable(() => ({ entry: m("signEntry"), request: m("signRequest"), message: m("signMessage"), background: m("signBackground"), page: m("signPage"), framework: m("signFramework") }));

/**
 * The sign of a city's gates: "22 request gates", or with several kinds "28 gates: 22 request, 5 message, 1 entry",
 * the most first, in the colour of the most. One sign per city: signs per kind side by side took each other's room,
 * and the rarest kind, placed first, pushed out the one that answers most.
 */
export function gateSign(c: { gates: number; byKind: Partial<Record<GateKind, number>> }): { text: string; kind: GateKind } | null {
  const kinds = GATE_KINDS.filter((k) => (c.byKind[k] ?? 0) > 0).sort((a, b) => c.byKind[b]! - c.byKind[a]! || GATE_KINDS.indexOf(a) - GATE_KINDS.indexOf(b));
  const first = kinds[0];
  if (first === undefined) return null;
  if (kinds.length === 1) {
    const n = c.byKind[first]!;
    return { text: `${fmt(n)} ${n === 1 ? START_KIND_TEXT[first].one : START_KIND_TEXT[first].many}`, kind: first };
  }
  return { text: m("gatesSign", { count: c.gates, kinds: kinds.map((k) => `${fmt(c.byKind[k]!)} ${SIGN_WORD[k]}`).join(", ") }), kind: first };
}

/** Paints with the version of the language their signs were written in. */
const gatePaints = new WeakMap<GatesResult, { at: number; paint: RelationPaint }>();

/** The gates without a selection. */
export function paintGates(city: CityPackage, g: GatesResult | null): RelationPaint {
  if (!g) return dayPaint();
  const known = gatePaints.get(g);
  if (known && known.at === localeVersion()) return known.paint;
  const n = city.nodeCount;
  const palette = [...city.palette];
  const root = palette.push(PATH_COLORS.root) - 1;
  const slot = {} as Record<GateKind, number>;
  for (const k of GATE_KINDS) slot[k] = palette.push(PATH_COLORS.gates[k]) - 1;
  const colors = Uint16Array.from(city.color);
  const states = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (city.kind[i] === NodeKind.Building) states[i] = NodeState.Dimmed;
  const patterned = gatePatterns(g).size > 1;
  for (const s of g.starts) {
    if (isGateKind(s.kind)) {
      colors[s.node] = slot[s.kind];
      const p = patterned ? gatePattern(s) : "solid";
      states[s.node] = NodeState.Highlighted | (p === "hatch" ? NodeState.Hatched : p === "dots" ? NodeState.Dotted : 0);
    } else {
      colors[s.node] = root;
      states[s.node] = 0;
    }
  }
  const paint: RelationPaint = { ...dayPaint(), daylight: "dusk", states, colors, palette, labels: gateLabels(city, g) };
  gatePaints.set(g, { at: localeVersion(), paint });
  return paint;
}

/** Per city one sign of its gates at its southern edge (the cities with the most first), then the entry points by name. */
export function gateLabels(city: CityPackage, g: GatesResult): ArcLabel[] {
  const labels: ArcLabel[] = [];
  const cities = [...g.cities].filter((c) => c.gates > 0).sort((a, b) => b.gates - a.gates || a.node - b.node);
  for (const c of cities.slice(0, GATE_CITY_SIGNS)) {
    const sign = gateSign(c);
    if (sign) labels.push({ node: c.node, text: sign.text, color: PATH_COLORS.gates[sign.kind], at: gateSignAt(city, c.node) });
  }
  const entries = g.starts.filter((s) => s.kind === "entry");
  for (const s of entries.slice(0, ENTRY_NAMES)) if (labels.length < LABELS_MAX) labels.push({ node: s.node, text: m("entryLabel", { name: cut(labelOf(city, s.node)) }), color: PATH_COLORS.gates.entry });
  return labels;
}

const paints = new WeakMap<PathResult, Map<string, RelationPaint>>();

/**
 * States, colours, arcs and labels of the lens. Without buildings or relations the city stays in daylight (the legend
 * says why); without a selection it shows the gates.
 */
export function paintPath(city: CityPackage | null, r: PathResult | null, view: PathView = DEFAULT_PATH_VIEW): RelationPaint {
  if (!city || city.stage !== "full" || !r) return dayPaint();
  if (r.mode === "gates") return paintGates(city, r.gates);
  if (!r.available || r.unknown.length > 0) return dayPaint();
  const front = frontIndex(r, view);
  const key = `${front}|${view.station ?? ""}|${localeVersion()}`;
  let byKey = paints.get(r);
  if (!byKey) paints.set(r, (byKey = new Map()));
  const known = byKey.get(key);
  if (known) return known;

  const n = city.nodeCount;
  const C = PATH_COLORS;
  // Rising with strength, so the mini map shows a district in its strongest colour: the stations last.
  const palette = [...city.palette];
  const at = {
    area: palette.push(C.area) - 1,
    hub: palette.push(C.hub) - 1,
    tests: palette.push(C.tests) - 1,
    onward3: palette.push(C.onward[3]) - 1,
    onward2: palette.push(C.onward[2]) - 1,
    onward1: palette.push(C.onward[1]) - 1,
    quiet: palette.push(C.quiet) - 1,
    back: palette.push(C.back) - 1,
    gate: {} as Record<GateKind, number>,
    onward0: palette.push(C.onward[0]) - 1,
    station: palette.push(C.station) - 1,
  };
  for (const k of GATE_KINDS) at.gate[k] = palette.push(C.gates[k]) - 1;
  const colors = Uint16Array.from(city.color);
  const states = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (city.kind[i] === NodeKind.Building) states[i] = NodeState.Dimmed;
  const arcs: RenderArc[] = [];
  const labels: ArcLabel[] = [];
  const label = (l: ArcLabel) => {
    if (labels.length < LABELS_MAX && !labels.some((x) => x.node === l.node && !x.at)) labels.push(l);
  };
  const ways = shownWays(r);

  if (r.mode === "onward") {
    for (let i = 0; i < n; i++) {
      const d = r.distance[i]!;
      if (d === 0 || city.kind[i] !== NodeKind.Building) continue;
      const test = (city.flags[i]! & Flag.Test) !== 0;
      colors[i] = test ? at.tests : d === 1 ? at.onward1 : d === 2 ? at.onward2 : at.onward3;
      states[i] = d >= 3 && r.wide ? 0 : NodeState.Highlighted | (test ? NodeState.Dotted : 0);
    }
    for (const v of r.from) {
      colors[v] = at.onward0;
      states[v] = NodeState.Highlighted;
    }
    // The direct steps as arcs from the selection (a selected district or city: from its plate).
    const source = r.from.length === 1 ? r.from[0]! : r.fromNode;
    const chainNodes = new Set(r.chain.stations.map((s) => s.node));
    if (source !== null) {
      for (const d of r.direct) {
        if (chainNodes.has(d.node) && r.chain.stations[1]?.node === d.node) continue;
        if (d.step) arcs.push(stepArc(city, source, d.node, d.step, false));
      }
    }
  } else {
    // The types of a selected district or city: the dark shape in a cool grey, so the ends of the way read as areas.
    for (const end of r.mode === "between" ? [r.from, r.to] : [r.to]) {
      if (end.length < 2) continue;
      for (const v of end) {
        colors[v] = at.area;
        states[v] = 0;
      }
    }
  }

  // The ways: the quiet ones first, the one in front over them.
  const order = ways.map((_, k) => k).filter((k) => k !== front);
  if (front >= 0) order.push(front);
  for (const k of order) {
    const s = ways[k]!;
    const isFront = k === front;
    s.way.stations.forEach((st, i) => {
      if (city.kind[st.node] !== NodeKind.Building) return;
      const start = i === 0 && s.start?.start && isGateKind(s.start.start.kind) ? s.start.start.kind : i === 0 && s.role === "entered" ? "entry" : null;
      colors[st.node] = start ? at.gate[start] : s.role === "back" ? at.back : isFront ? at.station : at.quiet;
      states[st.node] = NodeState.Highlighted;
      if (i > 0 && st.step) arcs.push(stepArc(city, s.way.stations[i - 1]!.node, st.node, st.step, isFront));
    });
    if (s.way.around !== undefined && isFront) {
      colors[s.way.around] = at.hub;
      states[s.way.around] = NodeState.Highlighted | NodeState.Hatched;
    }
  }
  // A selected type that no way reaches still glows: it is what the question is about.
  if (r.mode !== "onward") {
    const ends = r.mode === "between" ? [r.from, r.to] : [r.to];
    for (const list of ends) {
      if (list.length !== 1 || states[list[0]!] !== NodeState.Dimmed) continue;
      colors[list[0]!] = at.station;
      states[list[0]!] = NodeState.Highlighted;
    }
  }

  // Station numbers of the way in front: first and last, the walked one, then the rest in order.
  if (front >= 0) {
    const s = ways[front]!;
    const w = s.way;
    const color = s.role === "back" ? C.back : C.station;
    const last = w.stations.length - 1;
    const order = [0, last, ...(view.station !== null && view.station > 0 && view.station < last ? [view.station] : []), ...w.stations.map((_, i) => i).filter((i) => i > 0 && i < last)];
    for (const i of [...new Set(order)]) {
      const st = w.stations[i]!;
      let text = stationSign(city, w, i, view.station === i);
      if (i === 0 && s.role === "entered") text += ` · ${m("entered")}`;
      else if (i === 0 && s.start) text += ` · ${startKindWord(s.start.kind)}`;
      label({ node: st.node, text, color: i === 0 && s.start?.start && isGateKind(s.start.start.kind) ? C.gates[s.start.start.kind] : i === 0 && s.role === "entered" ? C.gates.entry : color });
    }
    if (w.around !== undefined) label({ node: w.around, text: m("roundHubSign", { name: cut(labelOf(city, w.around)) }), color: C.hub });
  }
  if (r.mode === "onward") {
    for (const d of r.direct.filter((x) => !r.chain.stations.some((s) => s.node === x.node)).slice(0, DIRECT_NAMED)) label({ node: d.node, text: cut(labelOf(city, d.node)), color: C.onward[1] });
  }
  // With no way, the selection says so where it stands.
  if (ways.length === 0 || (r.mode === "between" && r.ways.length === 0)) {
    const node = r.mode === "between" ? r.fromNode : r.mode === "gate" ? r.toNode : null;
    if (node !== null && city.kind[node] === NodeKind.Building) label({ node, text: cut(labelOf(city, node)), color: C.station });
  }

  const paint: RelationPaint = { ...dayPaint(), mode: "off", daylight: "dusk", states, colors, palette, strongest: true, arcs, labels, truncated: false };
  byKey.set(key, paint);
  return paint;
}

// --- words ---------------------------------------------------------------------------------------------------

/** No way between two, but the search ran out of variants: the words of `look` (English, as the agent reads them). */
export const PATH_LIMITED_NONE: string = m("limitedNone");
/** Ways found, but the search ran out of variants: the words of `look` (English, as the agent reads them). */
export const PATH_LIMITED_SOME: string = m("limitedSome");

const notKnownSentence = () => m("notKnown");

/** The question the scene asks, in a few words for chips and the legend. */
export const QUESTION_WORDS: Record<PathMode, { label: string; title: string }> = localTable(() => ({
  gate: { label: m("qGate"), title: m("qGateTitle") },
  between: { label: m("qBetween"), title: m("qBetweenTitle") },
  onward: { label: m("qOnward"), title: m("qOnwardTitle") },
}));

/** "From the gates: 3 steps from the request gate OrdersController; 12 of 40 gates reach it". */
export function pathSentence(city: CityPackage, r: PathResult): string {
  if (r.mode === "gates") return r.gates ? capital(gatesSummaryText(r.gates)) : m("waiting");
  return capital(pathSummaryText(city, r));
}

/** What a step does, from the station before: "calls (4 places)", "is implemented by (one of 3)". */
function stepWords(step: PathStep | null): string {
  return step ? stepText(step).replace(/ locations?\)/, (x) => x.replace("location", "place")) : m("start");
}

/** "OrdersService calls (4 places) it" / "OrdersService ruft ihn auf (4 Stellen)": the step that leads to a station. */
function stepIt(step: PathStep, before: string): string {
  return locale() === "de" ? stepOnto(step, before) : m("stepIt", { before, step: stepWords(step) });
}

/** "from the request gate X" / "vom Anfragetor X", "von der Seite X". */
function fromKind(kind: StartKind | "test", name: string): string {
  return m(startKindGender(kind) === "f" ? "fromKindF" : "fromKindM", { kind: startKindWordAfterVon(kind), name });
}

const countWord = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;

const SWATCH_DISPATCH = "dotted" as const;

/** The whole legend for the panel Lenses. */
export function pathKey(city: CityPackage | null, r: PathResult | null, view: PathView = DEFAULT_PATH_VIEW): LensKey {
  const title = m("keyTitle");
  if (!city || city.stage !== "full" || !r) return { title, rows: [], notes: [m("waitingDot")] };
  if (r.mode === "gates") return gatesKey(city, r.gates);
  if (r.unknown.length > 0) return { title, rows: [], notes: [m("notInCity", { list: r.unknown.join(", ") })] };
  if (!r.available) return { title, rows: [], notes: [m("daylight", { sentence: capital(notKnownSentence()) })] };
  const rows: KeyRow[] = [];
  const ways = shownWays(r);
  const front = frontIndex(r, view);
  const notes = [`${pathSentence(city, r)}.`];
  if (r.mode === "onward") {
    const all = r.types + r.tests;
    const share = (c: number) => (all > 0 ? c / all : 0);
    rows.push({ swatch: "box", color: PATH_COLORS.onward[0], label: m("selection"), count: r.from.length, title: m("selectionTitle") });
    for (const stage of [1, 2, 3]) {
      const count = r.stages[stage]!;
      if (count === 0 && stage > 1) continue;
      const receding = stage === 3 && r.wide;
      rows.push({ swatch: "box", color: PATH_COLORS.onward[stage]!, label: stage === 1 ? m("direct") : stage === 2 ? m("distance2") : m("distance3"), ...(receding ? { detail: m("receding"), barColor: "#6f7b8a" } : {}), count, share: share(count), title: stage === 1 ? m("directTitle") : m("throughTitle") });
    }
    if (r.tests > 0) rows.push({ swatch: "dots", color: PATH_COLORS.tests, label: m("tests"), detail: m("dotted"), count: r.tests, share: share(r.tests), title: m("testsTitle") });
    if (r.chain.hops > 0) rows.push({ swatch: "box", color: PATH_COLORS.station, label: m("chain"), detail: m("numbered"), count: r.chain.stations.length, title: m("chainTitle") });
    if (r.wide) notes.push(m("wideNote", { percent: Math.round(r.share * 100) }));
    if (r.direct.length > 0) {
      const list = r.direct.map((d) => m("directItem", { step: stepWords(d.step), name: labelOf(city, d.node) })).join("; ");
      notes.push(r.stages[1]! > r.direct.length ? m("directNoteMore", { list, count: r.stages[1]! - r.direct.length }) : m("directNote", { list }));
    }
    if (r.uncertain > 0) notes.push(m("uncertainNote", { count: r.uncertain }));
  } else {
    ways.forEach((s, k) => {
      const isFront = k === front;
      const color = s.role === "back" ? PATH_COLORS.back : isFront ? PATH_COLORS.station : PATH_COLORS.quiet;
      const what = s.role === "back" ? m("theWayBack") : s.role === "entered" && s.start ? m("enteredFrom", { name: labelOf(city, s.start.node) }) : s.start ? m("fromName", { name: labelOf(city, s.start.node) }) : m("wayN", { n: k + 1 });
      rows.push({ swatch: "box", color, label: `${isFront ? "▶ " : ""}${what}`, detail: `${hopsText(s.way.hops)} · ${wayReasonText(factsOf(city, s.way), s.way.hops)}`, count: s.way.stations.length, title: isFront ? m("frontTitle") : m("otherTitle") });
    });
    if (r.mode === "gate") {
      if (r.self) notes.push(m("selfNote", { article: withArticle(startKindWord(r.self.kind)), origin: startOriginText(r.self), what: START_KIND_TEXT[r.self.kind].what }));
      else if (r.enteredSelf) notes.push(m("enteredSelf"));
      const roots = r.reached.roots > 0 ? m("otherRoots", { count: r.reached.roots }) : "";
      const tests = r.reached.tests > 0 ? `; ${m("testCount", { count: r.reached.tests })}` : "";
      if (r.reached.gates > 0) notes.push(m("reachedNote", { count: r.reached.gates, of: m("gatesOf", { count: r.gateCount }), roots: roots ? m("andRoots", { roots }) : "", tests }));
      else if (r.reached.roots + r.reached.tests > 0) notes.push(m("noGateNote", { roots: roots ? m("rootsDo", { roots }) : "", tests }));
    }
    // The search may run out of variants (`limited`): then "no way" means none found within the limit, as look says.
    if (r.mode === "between" && r.ways.length === 0 && r.limited) notes.push(m("limitedNone"));
    else if (r.mode === "between" && r.ways.length === 0) notes.push(r.back ? m("noForward") : m("noEither"));
    if (r.mode === "between" && r.equal > 1) notes.push(r.equal >= 1e15 ? m("equalMany") : m("equalCount", { count: r.equal }));
    if (r.mode === "between" && r.ways.length > 0 && r.limited) notes.push(m("limitedSome"));
    const around = ways[front]?.way.around;
    if (around !== undefined) notes.push(m("aroundNote", { name: labelOf(city, around) }));
  }
  // The kinds of steps on screen, as the arcs show them.
  const steps = new Set<string>();
  let uncertain = false;
  let dispatch = false;
  const drawn = r.mode === "onward" ? [r.chain, { stations: r.direct, hops: r.direct.length, score: 0 }] : ways.map((s) => s.way);
  for (const w of drawn) {
    for (const st of w.stations) {
      if (!st.step) continue;
      if (st.step.kind === "dispatch") dispatch = true;
      else steps.add(st.step.kind);
      if (st.step.uncertain && st.step.kind !== "dispatch") uncertain = true;
    }
  }
  for (const k of EDGE_KINDS) if (steps.has(k)) rows.push({ swatch: "line", color: arcKindColor(k), label: KIND_WORDS[k], detail: m("stepExample", { clause: stepClause(k, "A", "B") }), explain: true });
  if (dispatch) rows.push({ swatch: SWATCH_DISPATCH, color: arcKindColor("inherit"), label: m("dispatch"), detail: m("dispatchDetail"), explain: true });
  if (uncertain) rows.push({ swatch: "dashed", color: "#9aa7b4", label: m("uncertainStep"), detail: m("uncertainDetail"), explain: true });
  if (r.kinds) notes.push(m("onlyKinds", { kinds: r.kinds.map((k) => KIND_WORDS[k]).join(", ") }));
  notes.push(...pathLimits());
  return { title, rows, notes };
}

function gatesKey(city: CityPackage, g: GatesResult | null): LensKey {
  const title = m("gatesTitle");
  if (!g) return { title, rows: [], notes: [m("waitingDot")] };
  const rows: KeyRow[] = [];
  const t = g.total;
  const all = t.gates + t.roots + t.tests;
  const share = (c: number) => (all > 0 ? c / all : 0);
  for (const k of GATE_KINDS) {
    const count = t.byKind[k] ?? 0;
    if (count === 0) continue;
    rows.push({ swatch: "box", color: PATH_COLORS.gates[k], label: START_KIND_TEXT[k].many, detail: START_KIND_TEXT[k].what, count, share: share(count), title: `${capital(START_KIND_TEXT[k].many)}: ${START_KIND_TEXT[k].what}` });
  }
  if (t.roots > 0) rows.push({ swatch: "box", color: PATH_COLORS.root, label: m("otherRootsWord"), detail: ROOT_KINDS_ONLY.filter((k) => (t.byKind[k] ?? 0) > 0).map((k) => countWord(t.byKind[k]!, START_KIND_TEXT[k].one, START_KIND_TEXT[k].many)).join(", "), count: t.roots, share: share(t.roots), title: m("rootsTitle") });
  if (t.tests > 0) rows.push({ swatch: "box", color: "#3a4452", label: m("tests"), detail: m("ownStarts"), count: t.tests, share: share(t.tests), title: m("testStartsTitle") });
  const patterns = gatePatterns(g);
  if (patterns.size > 1) {
    const sample = PATH_COLORS.gates.request;
    if (patterns.has("solid")) rows.push({ swatch: "box", color: sample, label: m("solid"), detail: m("solidDetail"), explain: true });
    if (patterns.has("hatch")) rows.push({ swatch: "hatch-fill", color: sample, label: m("hatched"), detail: m("hatchedDetail"), explain: true });
    if (patterns.has("dots")) rows.push({ swatch: "dots", color: sample, label: m("dotted"), detail: m("dottedDetail"), explain: true });
  }
  const notes = [`${capital(gatesSummaryText(g))}.`];
  if (patterns.size === 1) notes.push(patterns.has("solid") ? (t.bySource.usage ? m("allGatesUsage") : m("allGatesCertain")) : patterns.has("hatch") ? m("allGatesDerived") : m("allGatesNames"));
  if (g.usage && g.cities.some((c) => c.basis === "roles" && c.gates > 0)) notes.push(m("notJudged"));
  notes.push(m("gatesHow"));
  return { title, rows, notes };
}

/** The legend line. */
export function pathLegendLine(city: CityPackage | null, r: PathResult | null, view: PathView = DEFAULT_PATH_VIEW): LegendItem[] {
  if (!city || city.stage !== "full" || !r) return [{ swatch: "none", text: m("waitingLine") }];
  if (r.mode === "gates") {
    const g = r.gates;
    if (!g || g.total.gates + g.total.roots === 0) return [{ swatch: "none", text: m("noGatesKnownModel") }];
    const items: LegendItem[] = [];
    for (const k of GATE_KINDS) if ((g.total.byKind[k] ?? 0) > 0) items.push({ swatch: "box", color: PATH_COLORS.gates[k], text: `${START_KIND_TEXT[k].many} ${fmt(g.total.byKind[k]!)}` });
    if (g.total.roots > 0) items.push({ swatch: "box", color: PATH_COLORS.root, text: m("otherRootsCount", { count: g.total.roots }) });
    return items;
  }
  if (r.unknown.length > 0) return [{ swatch: "none", text: m("notInCityLine", { list: r.unknown.join(", ") }) }];
  if (!r.available) return [{ swatch: "none", text: notKnownSentence() }];
  const items: LegendItem[] = [];
  if (r.mode === "onward") {
    items.push({ swatch: "box", color: PATH_COLORS.onward[0], text: m("selection") }, { swatch: "box", color: PATH_COLORS.onward[1], text: m("directCount", { count: r.stages[1]! }) });
    if (r.stages[2]! > 0) items.push({ swatch: "box", color: PATH_COLORS.onward[2], text: m("distance2Count", { count: r.stages[2]! }) });
    if (r.stages[3]! > 0) items.push({ swatch: "box", color: PATH_COLORS.onward[3], text: m(r.wide ? "distance3Receding" : "distance3Count", { count: r.stages[3]! }) });
    if (r.chain.hops > 0) items.push({ swatch: "box", color: PATH_COLORS.station, text: m("chainNumbered") });
  } else {
    const ways = shownWays(r);
    const s = ways[frontIndex(r, view)];
    if (!s) items.push({ swatch: "none", text: pathSentence(city, r) });
    else {
      items.push({ swatch: "box", color: s.role === "back" ? PATH_COLORS.back : PATH_COLORS.station, text: m(s.role === "back" ? "wayBackStations" : "stations", { count: s.way.stations.length }) });
      if (ways.length > 1) items.push({ swatch: "box", color: PATH_COLORS.quiet, text: m("otherWays", { count: ways.length - 1 }) });
      const kinds = new Set<string>();
      let dispatch = false;
      let uncertain = false;
      for (const st of s.way.stations) {
        if (!st.step) continue;
        if (st.step.kind === "dispatch") dispatch = true;
        else kinds.add(st.step.kind);
        if (st.step.uncertain && st.step.kind !== "dispatch") uncertain = true;
      }
      for (const k of EDGE_KINDS) if (kinds.has(k)) items.push({ swatch: "line", color: arcKindColor(k), text: KIND_WORDS[k] });
      if (dispatch) items.push({ swatch: SWATCH_DISPATCH, color: arcKindColor("inherit"), text: m("dispatch") });
      if (uncertain) items.push({ swatch: "dashed", color: "#9aa7b4", text: m("uncertain") });
    }
  }
  items.push({ swatch: "none", text: m("approximation") });
  return items;
}

// --- filter bar ----------------------------------------------------------------------------------------------

/** What a chip does: a selection without one symbol, another question, another way in front, all kinds, a walk. */
export type PathAction = { select: string[] } | { path: PathMode | null } | { way: number } | { kinds: null } | { walk: true };

export interface PathChip {
  text: string;
  title: string;
  /** What removing the chip does (×); absent for a chip that only informs. */
  remove?: PathAction;
  /** What a click on the chip does (a button chip). */
  pick?: PathAction;
}

/** A group of choices in the filter bar: the question, the way in front. */
export interface PathChoice {
  label: string;
  options: { text: string; title: string; on: boolean; pick: PathAction; disabled?: boolean }[];
}

/** The questions the lens can ask with this many selected, and the one asked. */
export function pathChoices(city: CityPackage | null, select: readonly string[], r: PathResult | null, view: PathView = DEFAULT_PATH_VIEW): PathChoice[] {
  if (select.length === 0) return [];
  const asked = r && r.mode !== "gates" ? r.mode : null;
  const out: PathChoice[] = [
    {
      label: m("question"),
      options: (["gate", "between", "onward"] as const).map((q) => ({
        text: QUESTION_WORDS[q].label,
        title: q === "between" && select.length < 2 ? m("ctrlClick", { title: QUESTION_WORDS[q].title }) : QUESTION_WORDS[q].title,
        on: asked === q,
        // The question the selection implies is no choice of its own: picking it clears the scene's field.
        pick: { path: q === (select.length >= 2 ? "between" : "gate") ? null : q },
      })),
    },
  ];
  const ways = shownWays(r);
  if (ways.length > 1) {
    const front = frontIndex(r, view);
    out.push({ label: m("way"), options: ways.map((s, k) => ({ text: String(k + 1), title: wayTitle(city, s, k), on: k === front, pick: { way: k } })) });
  }
  return out;
}

/** "Way 2: from the request gate AdminController, 3 steps": what a chip of the ways stands for. */
function wayTitle(city: CityPackage | null, s: ShownWay, k: number): string {
  const first = s.way.stations[0]!.node;
  const name = city ? (city.strings[city.labelRef[first]!] ?? "") : "";
  const from = s.role === "entered" ? m("enteredFrom", { name }) : s.start ? fromKind(s.start.kind, name) : s.role === "back" ? m("wayBackFrom", { name }) : m("fromName", { name });
  return m(s.way.around !== undefined ? "wayTitleRound" : "wayTitle", { n: k + 1, from, hops: hopsText(s.way.hops) });
}

/**
 * The filter bar: the selection (each removable), the answer in a few words, how many gates reach it, the
 * kinds of the focus (removable), and "Walk this path".
 */
export function pathChips(city: CityPackage | null, select: readonly string[], r: PathResult | null, label: (id: string) => string, view: PathView = DEFAULT_PATH_VIEW): PathChip[] {
  if (!city || city.stage !== "full" || !r) return [];
  if (r.mode === "gates") {
    const g = r.gates;
    if (!g) return [];
    const cities = g.cities.filter((c) => c.gates > 0).length;
    const chips: PathChip[] = [{ text: g.total.gates + g.total.roots === 0 ? m("noGatesKnown") : m("gatesInCities", { gates: m("gateCount", { count: g.total.gates }), cities: m("cityCountIn", { count: cities }) }), title: `${capital(gatesSummaryText(g))}.` }];
    chips.push({ text: m("selectType"), title: m("selectTypeTitle") });
    return chips;
  }
  const chips: PathChip[] = select.map((id, k) => ({ text: select.length === 2 ? m(k === 0 ? "chipFrom" : "chipTo", { name: label(id) }) : label(id), title: m("removeTitle"), remove: { select: select.filter((s) => s !== id) } }));
  if (r.unknown.length > 0) return [...chips, { text: m("notInCityChip"), title: m("notInCityTitle", { list: r.unknown.join(", ") }) }];
  if (!r.available) return [...chips, { text: m("relationsNotKnown"), title: capital(notKnownSentence()) }];
  chips.push({ text: shortAnswer(city, r), title: `${pathSentence(city, r)}. ${pathLimits()[0]}` });
  if (r.mode === "gate" && r.gateCount > 0 && r.gates.length > 0) chips.push({ text: m("reachChip", { count: r.reached.gates, of: m("gatesOf", { count: r.gateCount }) }), title: m("reachTitle") });
  if (r.kinds) chips.push({ text: m("onlyChip", { kinds: r.kinds.map((k) => KIND_WORDS[k]).join(", ") }), title: m("allKinds"), remove: { kinds: null } });
  const front = shownWays(r)[frontIndex(r, view)];
  if (front && front.way.stations.length >= 2) chips.push({ text: m("walk"), title: m("walkTitle"), pick: { walk: true } });
  return chips;
}

/** The answer in a few words for its chip. */
function shortAnswer(city: CityPackage, r: Exclude<PathResult, { mode: "gates" }>): string {
  if (r.mode === "between") {
    if (r.toNode === null) return m("selectSecond");
    if (r.same) return m("shareType");
    if (r.ways.length === 0 && r.limited) return m("noneInLimit");
    if (r.ways.length === 0) return r.back ? m("noWayBack", { hops: hopsText(r.back.hops) }) : m("noWayEither");
    const w = r.ways[0]!;
    const hops = hopsText(w.hops);
    const text = w.around !== undefined ? m("hopsRound", { hops }) : r.equal > 1 ? (r.equal >= 1e15 ? m("hopsEqualMany", { hops }) : m("hopsEqual", { hops, count: r.equal })) : hops;
    return r.limited ? m("limitReached", { text }) : text;
  }
  if (r.mode === "gate") {
    if (r.test) return m("aTest");
    if (r.gates.length > 0) return m("hopsFrom", { hops: hopsText(r.gates[0]!.way.hops), name: labelOf(city, r.gates[0]!.node) });
    if (r.self) return m("itself", { article: withArticle(startKindWord(r.self.kind)) });
    if (r.roots.length > 0) return m(startKindGender(r.roots[0]!.kind) === "f" ? "noGateFromF" : "noGateFromM", { hops: hopsText(r.roots[0]!.way.hops), kind: startKindWordAfterVon(r.roots[0]!.kind) });
    if (r.tests.length > 0) return m("onlyTests");
    return m("noGateReaches");
  }
  if (r.types + r.tests === 0) return m("leadsNowhere");
  const types = m("typeCount", { count: r.types });
  return r.tests > 0 ? m("leadsToTests", { types, tests: m("testCount", { count: r.tests }) }) : m("leadsTo", { types });
}

// --- card and hover ----------------------------------------------------------------------------------------------

/** Where a node stands on the ways shown: the way index and station index, the way in front first. */
function stationOf(r: PathResult, view: PathView, node: number): { k: number; i: number; s: ShownWay } | null {
  const ways = shownWays(r);
  const front = frontIndex(r, view);
  const order = front >= 0 ? [front, ...ways.map((_, k) => k).filter((k) => k !== front)] : [];
  for (const k of order) {
    const i = ways[k]!.way.stations.findIndex((s) => s.node === node);
    if (i >= 0) return { k, i, s: ways[k]! };
  }
  return null;
}

/** "station 3 of 5 · calls (4 places)": the sign under the pointer; null where the lens has nothing to say. */
export function pathHover(city: CityPackage | null, r: PathResult | null, node: number, view: PathView = DEFAULT_PATH_VIEW): string | null {
  if (!city || !r || city.kind[node] !== NodeKind.Building) return null;
  if (r.mode === "gates") {
    const g = r.gates;
    if (!g) return null;
    const s = startAt(g, node);
    if (s) return isGateKind(s.kind) ? `${START_KIND_TEXT[s.kind].one} · ${startOriginText(s)}` : m("hoverNoGate", { kind: START_KIND_TEXT[s.kind].one, origin: startOriginText(s) });
    return g.test[node] ? m("hoverTest") : null;
  }
  if (!r.available) return null;
  const at = stationOf(r, view, node);
  if (at) {
    const params = { i: at.i + 1, n: at.s.way.stations.length, k: at.k + 1 };
    const head = at.k === frontIndex(r, view) ? m("hoverStation", params) : m("hoverStationWay", params);
    return `${head}${at.i > 0 ? ` · ${stepWords(at.s.way.stations[at.i]!.step)}` : at.s.role === "entered" ? ` · ${m("entered")}` : at.s.start ? ` · ${startKindWord(at.s.start.kind)}` : ""}`;
  }
  if (r.mode === "onward") {
    if (r.from.includes(node)) return m("selection");
    const d = r.distance[node]!;
    return d === 0 ? m("notReached") : d === 1 ? m("direct") : m("distanceN", { d });
  }
  return m("notOnWay");
}

/** What the card says first in this lens, for one node. */
export function pathCard(city: CityPackage | null, r: PathResult | null, node: number, view: PathView = DEFAULT_PATH_VIEW): string[] | null {
  if (!city || !r) return null;
  const kind = city.kind[node];
  if (r.mode === "gates") {
    const g = r.gates;
    if (!g) return null;
    if (kind === NodeKind.Building) {
      const s = startAt(g, node);
      if (s) {
        const lines = [`${capital(withArticle(START_KIND_TEXT[s.kind].one))}: ${START_KIND_TEXT[s.kind].what}.`, isGateKind(s.kind) ? `${capital(startOriginText(s))}.` : m("notGateStart", { origin: capital(startOriginText(s)) })];
        // The kind of entry the model names: "The analysis names it as an MCP tool (via Tool)."
        if (s.entry !== undefined) {
          const e = city.usageInfo?.entries?.find((x) => x.node === node);
          lines.push(m("cardEntry", { entry: entryTextL(e?.via ? { kind: s.entry, via: e.via } : { kind: s.entry }) }));
        }
        return lines;
      }
      return [g.test[node] ? m("cardTest") : m("notAGate")];
    }
    if (kind === NodeKind.City) {
      const c = g.cities.find((x) => x.node === node);
      if (!c || c.gates + c.roots === 0) return [m("noGatesCity")];
      const lines = [`${m("gateCount", { count: c.gates })}${c.gates > 0 ? ` (${gateKindsWords(c.byKind)})` : ""}${c.roots > 0 ? `; ${m("otherRoots", { count: c.roots })}` : ""}.`];
      lines.push(c.basis === "usage" ? m("fromUsage") : m("fromRoles"));
      return lines;
    }
    return null;
  }
  if (r.unknown.length > 0 || !r.available) return [pathSentence(city, r) + "."];
  const lines: string[] = [];
  const selected = r.mode === "between" ? r.fromNode === node || r.toNode === node : r.mode === "gate" ? r.toNode === node : r.fromNode === node;
  if (selected) lines.push(`${pathSentence(city, r)}.`);
  if (kind === NodeKind.Building) {
    const at = stationOf(r, view, node);
    if (at) {
      const st = at.s.way.stations[at.i]!;
      const before = at.i > 0 ? at.s.way.stations[at.i - 1]!.node : null;
      const params = { i: at.i + 1, n: at.s.way.stations.length, k: at.k + 1 };
      const head = at.k === frontIndex(r, view) ? m("cardStation", params) : m("cardStationOfWay", params);
      if (!selected || at.i > 0) lines.push(`${head}${before !== null && st.step ? `: ${stepIt(st.step, labelOf(city, before))}` : at.s.role === "entered" ? `: ${m("entered")}` : at.s.start ? `: ${withArticle(startKindWord(at.s.start.kind))}` : ""}.`);
      if (st.step?.uncertain) lines.push(m("cardUncertain"));
      if (st.step?.kind === "dispatch") lines.push(m("cardDispatch"));
    } else if (r.mode === "onward" && !selected) {
      const d = r.distance[node]!;
      lines.push(d === 0 ? m("cardNotReached") : d === 1 ? m("cardDirect") : m("cardReaches", { hops: hopsText(d) }));
    } else if (!selected) lines.push(m("cardNotOnWay"));
  }
  return lines.length > 0 ? lines : null;
}

/** The card of a selection of several: the answer for all of them together. */
export function pathSelectionCard(city: CityPackage | null, r: PathResult | null): string[] | null {
  if (!city || !r || r.mode === "gates") return null;
  const lines = [`${pathSentence(city, r)}.`];
  const s = shownWays(r)[0];
  if (s && r.available) lines.push(`${capital(hopsText(s.way.hops))}: ${wayReasonText(factsOf(city, s.way), s.way.hops)}.`);
  return lines;
}

function gateKindsWords(byKind: Partial<Record<StartKind, number>>): string {
  return GATE_KINDS.filter((k) => (byKind[k] ?? 0) > 0)
    .map((k) => `${fmt(byKind[k]!)} ${byKind[k] === 1 ? START_KIND_TEXT[k].one : START_KIND_TEXT[k].many}`)
    .join(", ");
}

// --- list ----------------------------------------------------------------------------------------------------

const lists = new WeakMap<PathResult, Map<string, ListModel>>();

const stationColumns = localList(() => [
  { key: "n", label: "#", numeric: true },
  { key: "name", label: m("colName") },
  { key: "step", label: m("colStep") },
  { key: "places", label: m("colPlaces"), numeric: true },
  { key: "where", label: m("colWhere") },
]);

/** The stations of a way as rows; a click flies to the station and keeps the selection (the way stays). */
function stationRows(city: CityPackage, w: PathWay): ListRow[] {
  return w.stations.map((st, i) => {
    const before = i > 0 ? w.stations[i - 1]!.node : null;
    return {
      index: st.node,
      look: true,
      cells: {
        n: i + 1,
        name: labelOf(city, st.node),
        step: before === null || !st.step ? m("start") : stepWords(st.step),
        places: st.step && st.step.kind !== "dispatch" ? st.step.locations : 0,
        where: placeText(city, st.node),
      },
      shown: { places: st.step && st.step.kind !== "dispatch" ? fmt(st.step.locations) : "" },
    };
  });
}

/** How many rows the list has, without building it twice (the badge on the rail). */
export function pathRowCount(city: CityPackage | null, r: PathResult | null, view: PathView = DEFAULT_PATH_VIEW): number | null {
  const model = pathList(city, r, view);
  return model ? model.rows.length : null;
}

/**
 * The list (`L`): without a selection the gates (name, kind, origin, where); for a way its stations with the step that
 * leads there and its places in the code, the other ways under it; onward the strongest chain, the direct steps and
 * the types it reaches, nearest first. A click on a station flies there and keeps the way.
 */
export function pathList(city: CityPackage | null, r: PathResult | null, view: PathView = DEFAULT_PATH_VIEW): ListModel | null {
  if (!city || city.stage !== "full" || !r) return null;
  const key = `${frontIndex(r, view)}|${localeVersion()}`;
  let byKey = lists.get(r);
  if (!byKey) lists.set(r, (byKey = new Map()));
  const known = byKey.get(key);
  if (known) return known;
  const model = buildList(city, r, view);
  byKey.set(key, model);
  return model;
}

function buildList(city: CityPackage, r: PathResult, view: PathView): ListModel {
  const columns = (...keys: string[]) => stationColumns().filter((c) => keys.length === 0 || keys.includes(c.key));
  if (r.mode === "gates") {
    const g = r.gates;
    if (!g || g.total.gates + g.total.roots === 0) return { title: m("cityGates"), columns: [], rows: [], empty: g?.topLevel ? m("noRootsTopLevel", { count: g.topLevel.files }) : g?.usage ? m("noRoots") : m("noRoleOrName") };
    const rows: ListRow[] = g.starts
      .filter((s) => isGateKind(s.kind))
      .map((s) => ({ index: s.node, cells: { name: labelOf(city, s.node), kind: START_KIND_TEXT[s.kind].one, origin: startOriginText(s), where: placeText(city, s.node) } }));
    const cities = [...g.cities].filter((c) => c.gates + c.roots > 0).sort((a, b) => b.gates - a.gates || a.node - b.node);
    const roots = g.starts.filter((s) => !isGateKind(s.kind));
    const sections: NonNullable<ListModel["sections"]> = [
      {
        title: m("gatesPerCity"),
        columns: [
          { key: "city", label: m("colCity") },
          { key: "gates", label: m("colGates"), numeric: true },
          { key: "kinds", label: m("colKinds") },
          { key: "roots", label: m("colOtherRoots"), numeric: true },
          { key: "basis", label: m("colFrom") },
        ],
        rows: cities.map((c) => ({ index: c.node, cells: { city: labelOf(city, c.node), gates: c.gates, kinds: gateKindsWords(c.byKind), roots: c.roots, basis: c.basis === "usage" ? m("basisUsage") : m("basisRoles") } })),
      },
    ];
    if (roots.length > 0) {
      sections.push({
        title: m("otherRootsSection", { count: roots.length }),
        columns: [
          { key: "name", label: m("colName") },
          { key: "kind", label: m("colKind") },
          { key: "where", label: m("colWhere") },
        ],
        rows: roots.slice(0, 2000).map((s) => ({ index: s.node, cells: { name: labelOf(city, s.node), kind: START_KIND_TEXT[s.kind].one, where: placeText(city, s.node) } })),
      });
    }
    return {
      title: `${capital(gatesSummaryText(g))}`,
      columns: [
        { key: "name", label: m("colName") },
        { key: "kind", label: m("colKind") },
        { key: "origin", label: m("colFrom") },
        { key: "where", label: m("colWhere") },
      ],
      rows,
      sections,
      footer: m("gatesFooter", { count: g.total.tests }),
    };
  }
  if (r.unknown.length > 0) return { title: m("path"), columns: [], rows: [], empty: m("notInCity", { list: r.unknown.join(", ") }) };
  if (!r.available) return { title: capital(notKnownSentence()), columns: [], rows: [], empty: m("serverGives") };
  const ways = shownWays(r);
  const front = frontIndex(r, view);
  if (r.mode === "onward") {
    if (r.types + r.tests === 0) return { title: pathSentence(city, r), columns: [], rows: [], empty: m("dependsOnNone") };
    const sections: NonNullable<ListModel["sections"]> = [];
    if (r.direct.length > 0) sections.push({ title: m("directSection"), columns: columns("name", "step", "places", "where"), rows: r.direct.map((d) => ({ index: d.node, look: true, cells: { name: labelOf(city, d.node), step: stepWords(d.step), places: d.step && d.step.kind !== "dispatch" ? d.step.locations : 0, where: placeText(city, d.node) } })) });
    const reached: ListRow[] = [];
    const order: number[] = [];
    for (let v = 0; v < r.distance.length; v++) if (r.distance[v]! > 0) order.push(v);
    order.sort((a, b) => r.distance[a]! - r.distance[b]! || a - b);
    for (const v of order.slice(0, ONWARD_ROWS_MAX)) reached.push({ index: v, look: true, cells: { name: labelOf(city, v), distance: r.distance[v]!, test: city.flags[v]! & Flag.Test ? m("testCell") : "", where: placeText(city, v) }, shown: { distance: r.distance[v] === 1 ? m("oneDirect") : fmt(r.distance[v]!) } });
    sections.push({
      title: order.length > ONWARD_ROWS_MAX ? m("reachedFirst", { max: ONWARD_ROWS_MAX, count: order.length }) : m("reachedAll", { count: order.length }),
      columns: [
        { key: "name", label: m("colName") },
        { key: "distance", label: m("colDistance"), numeric: true },
        { key: "test", label: m("colTest") },
        { key: "where", label: m("colWhere") },
      ],
      rows: reached,
    });
    return { title: m("chainTitleList", { sentence: pathSentence(city, r) }), columns: columns(), rows: r.chain.hops > 0 ? stationRows(city, r.chain) : [], sections, footer: m("onwardFooter") };
  }
  const s = ways[front];
  if (!s) return { title: pathSentence(city, r), columns: [], rows: [], empty: r.mode === "between" && r.toNode === null ? m("selectSecondList") : `${pathSentence(city, r)}.` };
  const sections: NonNullable<ListModel["sections"]> = ways
    .map((x, k) => ({ x, k }))
    .filter(({ k }) => k !== front)
    .map(({ x, k }) => ({ title: `${x.start ? m("wayHeadFrom", { n: k + 1, name: labelOf(city, x.start.node) }) : m("wayHead", { n: k + 1 })} · ${hopsText(x.way.hops)} · ${wayReasonText(factsOf(city, x.way), x.way.hops)}`, columns: columns(), rows: stationRows(city, x.way) }));
  const head = s.role === "back" ? m("theWayBackHead") : s.role === "entered" && s.start ? m("enteredHead", { name: labelOf(city, s.start.node) }) : s.start ? m("fromNameKind", { name: labelOf(city, s.start.node), kind: startKindWord(s.start.kind) }) : m("wayHead", { n: front + 1 });
  return {
    title: `${head} · ${hopsText(s.way.hops)} · ${wayReasonText(factsOf(city, s.way), s.way.hops)}`,
    columns: columns(),
    rows: stationRows(city, s.way),
    sections,
    footer: m("wayFooter", { sentence: pathSentence(city, r) }),
  };
}

// --- walk this path ----------------------------------------------------------------------------------------------

/**
 * A tour along the way in front (`pathTour` of core: one station per station of the way, origin `generated`), played
 * in this window. Each station keeps what is on screen (selection, lens, question) and frames its station; the texts
 * and the evidence are those of `pathTour`. No marks: the numbers of the lens stand at the stations already, and a
 * mark would read as a note of the agent. Null without a way of at least two stations.
 */
export function pathWalkTour(
  city: CityPackage | null,
  r: PathResult | null,
  view: PathView,
  select: readonly string[],
  mode: PathMode | undefined,
  focus: Focus | null = null,
  /** The documentation summary of a type, where the window has it: one sentence more per station. */
  summaryOf: ((id: string) => string | null) | null = null,
): Tour | null {
  if (!city || !r) return null;
  const s = shownWays(r)[frontIndex(r, view)];
  if (!s || s.way.stations.length < 2) return null;
  const first = labelOf(city, s.way.stations[0]!.node);
  const last = labelOf(city, s.way.stations[s.way.stations.length - 1]!.node);
  const title =
    s.role === "chain"
      ? m("walkOnward", { first })
      : s.role === "back"
        ? m("walkBack", { first, last })
        : s.role === "entered"
          ? m("walkEntered", { first, last })
          : s.start
          ? m(startKindGender(s.start.kind) === "f" ? "walkFromKindF" : "walkFromKindM", { kind: startKindWordAfterVon(s.start.kind), first, last })
          : m("walkFrom", { first, last });
  const tour = pathTour(city, s.way, title);
  tour.stations = tour.stations.map((st) => {
    // A long way leaves stations out (`TOUR_LIMITS.stations`, its first station says which): the station's own
    // frame names its building, not its place in the list.
    const at = st.scene.camera?.frame[0] ?? "";
    // The focus too: its kinds are part of the question, so the way stays the one on screen.
    const scene: Scene = { select: [...select], lens: "path", path: mode ?? null, focus, camera: { frame: [at], distance: "building" } };
    // What the type is for, in its author's words, where its documentation says it; never a text made up.
    const summary = at && summaryOf ? summaryOf(at) : null;
    const add = summary ? m("walkSummary", { summary: summary.replace(/`/g, "'") }) : null;
    // Before the closing paragraph of the last station (what the way is and is not), not after it.
    const cut = st.text.indexOf("\n\n");
    const said = add ? (cut >= 0 ? `${st.text.slice(0, cut)} ${add}${st.text.slice(cut)}` : `${st.text} ${add}`) : st.text;
    const text = said.length <= TOUR_LIMITS.text ? said : st.text;
    return { ...st, text, scene, seconds: stationSeconds({ ...st, text }) };
  });
  return tour;
}
