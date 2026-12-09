/**
 * The lens "Impact" (scenario B): what is affected if I change this? The numbers come from core
 * (`impactOf` in `lens-impact.ts`) over the type relations the package carries (`CityPackage.relations`), the same
 * function `look` and `show` use on the server, so window and agent say the same. The window computes them itself:
 * a click is answered without a round trip (about 25 ms at 100,000 types).
 *
 * - The city turns to dusk. The selection is brightest, with its outline; then the dependents in three stages by
 *   distance in the cool colour of "is used by": direct strong, distance 2 medium, distance 3 or more
 *   pale. Lightness falls with the distance, so the order reads for every kind of colour vision. Everything else
 *   is dimmed.
 * - When the impact is wide (a large share of the solution, `wide`), distance 3 or more recedes into the dark
 *   city instead of lighting it all up: what still discriminates are stages 1 and 2 and the direct dependents
 *   that carry the reach on (`carriers`), which carry their names.
 * - Never colour alone: tests have a tone of their own and are dotted (`NodeState.Dotted`); a type reached
 *   only through relations the provider marks uncertain is hatched (`NodeState.Hatched`), the pattern every lens
 *   uses for a state with a doubt. The card, the sign under the pointer and the list say the distance in words.
 * - The cities with dependents carry their count ("Web 20 (12 direct)").
 * - The kinds of relations are those of the focus (`scene.focus.kinds`). Tests and types reached only through
 *   uncertain relations can be hidden (`ImpactFilter`, a setting of the view, not of the scene): they are then
 *   dimmed and out of the list, and the filter bar says so with a way back.
 *
 * No DOM here, tested in Node.
 */

import {
  EDGE_KINDS,
  impactNearerRows,
  impactOf,
  impactTestTypes,
  impactRows,
  IMPACT_SELECTED,
  ImpactBit,
  NodeKind,
  type CityPackage,
  type ImpactGroup,
  type ImpactResult,
  type ImpactTestTypes,
  type TypeDetails,
  type KnownEdgeKind,
} from "@codecivitas/core";
import { duskShown } from "../render/lens-ramp.js";
import { NodeState, type ArcLabel } from "../render/types.js";
import { countText, type KeyRow, type LensKey } from "../ui/lens-key.js";
import { KIND_WORDS, type LegendItem, type ListModel, type ListRow, type ListToggle } from "../ui/panels.js";
import { labelOf, placeText } from "../ui/places.js";
import { dayPaint } from "./lens-tiers.js";
import type { RelationPaint } from "./relations.js";
import { formatNumber } from "../ui/number.js";
import { capital, localeVersion, messages } from "../i18n/i18n.js";
import {
  impactLegendRows as impactLegend,
  impactLimits,
  impactStages as impactStagesText,
  impactSummary as impactSummaryText,
  impactTests,
  impactTestsOutside,
  impactTestsUnknown,
  impactWay,
} from "../i18n/core/impact.js";

const m = messages("lens.impact", {
  cityCountSome: { en: "{name} {count} ({direct} direct)", de: "{name} {count} ({direct} direkt)" },
  cityCountAll: { en: "{name} {count} direct", de: "{name} {count} direkt" },
  usedBy: { en: { one: "{name} · used by {count} type", other: "{name} · used by {count} types" }, de: { one: "{name} · benutzt von {count} Typ", other: "{name} · benutzt von {count} Typen" } },
  ask: { en: "Select a type, district or city", de: "Wähle einen Typ, ein Viertel oder eine Stadt" },
  askKey: { en: "Select a type, district or city to see what depends on it, in stages by distance.", de: "Wähle einen Typ, ein Viertel oder eine Stadt, um zu sehen, was davon abhängt, in Stufen nach Entfernung." },
  askLine: { en: "select a type, district or city to see what depends on it", de: "wähle einen Typ, ein Viertel oder eine Stadt, um zu sehen, was davon abhängt" },
  askList: { en: "Select a type, district or city to list what depends on it.", de: "Wähle einen Typ, ein Viertel oder eine Stadt, um aufzulisten, was davon abhängt." },
  askTitle: { en: "The lens shows what depends on the selection, in stages by distance", de: "Die Linse zeigt, was von der Auswahl abhängt, in Stufen nach Entfernung" },
  notKnown: {
    en: "the type relations are not in this city package (an older layout); the server's look still knows them",
    de: "die Typbeziehungen sind nicht in diesem Stadtpaket (ein älteres Layout); der Server kennt sie über look noch",
  },
  title: { en: "Impact · what depends on the selection", de: "Auswirkung · was von der Auswahl abhängt" },
  waiting: { en: "Waiting for the buildings.", de: "Warte auf die Gebäude." },
  waitingLine: { en: "waiting for the buildings", de: "warte auf die Gebäude" },
  daylight: { en: "{sentence}. The city stays in daylight.", de: "{sentence}. Die Stadt bleibt im Tageslicht." },
  selection: { en: "selection", de: "Auswahl" },
  outlined: { en: "outlined", de: "umrandet" },
  selectionTitle: { en: "The types selected, and all types of a selected district or city", de: "Die ausgewählten Typen und alle Typen eines ausgewählten Viertels oder einer ausgewählten Stadt" },
  receding: { en: "receding", de: "tritt zurück" },
  stage1Title: { en: "{label}: uses the selection · {amount}", de: "{label}: benutzt die Auswahl · {amount}" },
  stage2Title: { en: "{label}: uses a direct dependent · {amount}", de: "{label}: benutzt einen direkt Abhängigen · {amount}" },
  tests: { en: "in test projects", de: "in Testprojekten" },
  dotted: { en: "dotted", de: "gepunktet" },
  hidden: { en: "hidden", de: "ausgeblendet" },
  hatched: { en: "hatched", de: "schraffiert" },
  testsTitle: {
    en: "Types in test projects, counted by their project (test classes, fixtures, fakes and helpers alike), in a tone of their own and dotted",
    de: "Typen in Testprojekten, nach ihrem Projekt gezählt (Testklassen, Fixtures, Fakes und Hilfsklassen gleichermaßen), in eigenem Farbton und gepunktet",
  },
  uncertainTitle: {
    en: "Reached only through relations the provider marks uncertain: reflection, dynamic calls, injection it could not resolve",
    de: "Nur über Beziehungen erreicht, die das Analysewerkzeug als unsicher markiert: Reflection, dynamische Aufrufe, Injektion, die es nicht auflösen konnte",
  },
  wideNote: {
    en: "A wide impact: it reaches {percent} % of the solution, so distance 3 or more recedes into the dusk. Stages 1 and 2 still tell apart what is close.",
    de: "Eine weite Auswirkung: Sie erreicht {percent} % der Solution, darum tritt Entfernung 3 und mehr in die Dämmerung zurück. Stufe 1 und 2 unterscheiden weiter, was nah ist.",
  },
  carriedNote: { en: "Carried on by {carriers}: direct dependents that are much used themselves.", de: "Weitergetragen von {carriers}: direkt Abhängige, die selbst viel benutzt werden." },
  carrier: { en: "{name} (used by {count})", de: "{name} (benutzt von {count})" },
  kindsNote: { en: "Only {kinds}: the kinds of the focus.", de: "Nur {kinds}: die Arten des Fokus." },
  nothingDepends: { en: "nothing depends on it", de: "nichts hängt davon ab" },
  directCount: { en: "direct {count}", de: "direkt {count}" },
  distance2Count: { en: "distance 2 {count}", de: "Entfernung 2 {count}" },
  distance3Count: { en: "3 or more {count}", de: "3 und mehr {count}" },
  distance3Receding: { en: "3 or more {count} (receding)", de: "3 und mehr {count} (tritt zurück)" },
  testsCount: { en: "in test projects {count}", de: "in Testprojekten {count}" },
  uncertainCount: { en: "uncertain only {count}", de: "nur unsicher {count}" },
  approximation: { en: "an approximation over type relations", de: "eine Näherung über Typbeziehungen" },
  relationsNotKnown: { en: "relations not known", de: "Beziehungen nicht bekannt" },
  removeSelection: { en: "Remove from the selection", de: "Aus der Auswahl entfernen" },
  typesIn: { en: { one: "{count} type in {cities}", other: "{count} types in {cities}" }, de: { one: "{count} Typ in {cities}", other: "{count} Typen in {cities}" } },
  cities: { en: { one: "{count} city", other: "{count} cities" }, de: { one: "{count} Stadt", other: "{count} Städten" } },
  noTypesOutside: { en: "no types outside the test projects", de: "keine Typen außerhalb der Testprojekte" },
  testCount: { en: { one: "{count} type in test projects", other: "{count} types in test projects" }, de: { one: "{count} Typ in Testprojekten", other: "{count} Typen in Testprojekten" } },
  hideTests: { en: "Hide the types in test projects", de: "Typen in Testprojekten ausblenden" },
  testsHidden: { en: "test projects hidden", de: "Testprojekte ausgeblendet" },
  showTests: { en: "Show the types in test projects", de: "Typen in Testprojekten zeigen" },
  uncertainChip: { en: "uncertain ({count})", de: "unsicher ({count})" },
  hideUncertain: { en: "Hide the types reached only through uncertain relations", de: "Typen ausblenden, die nur über unsichere Beziehungen erreicht werden" },
  uncertainHidden: { en: "uncertain hidden", de: "unsichere ausgeblendet" },
  showUncertain: { en: "Show the types reached only through uncertain relations", de: "Typen zeigen, die nur über unsichere Beziehungen erreicht werden" },
  onlyKinds: { en: "only {kinds}", de: "nur {kinds}" },
  allKinds: { en: "All kinds of relations", de: "Alle Arten von Beziehungen" },
  usesDirectly: { en: "uses the selection directly", de: "benutzt die Auswahl direkt" },
  atDistance: { en: "at distance {distance} from the selection", de: "in Entfernung {distance} von der Auswahl" },
  notAffected: { en: "not affected", de: "nicht betroffen" },
  direct: { en: "direct", de: "direkt" },
  distance: { en: "distance {distance}", de: "Entfernung {distance}" },
  test: { en: "in a test project", de: "im Testprojekt" },
  certainAt: { en: "certain at distance {distance}", de: "sicher in Entfernung {distance}" },
  nearerCell: { en: "nearer only uncertain (certain: {distance})", de: "näher nur unsicher (sicher: {distance})" },
  nearerNote: {
    en: {
      one: "{count} type is certainly affected, but nearer only through an uncertain relation; the list and the sign under the pointer name both distances.",
      other: "{count} types are certainly affected, but nearer only through an uncertain relation; the list and the sign under the pointer name both distances.",
    },
    de: {
      one: "{count} Typ ist sicher betroffen, aber näher nur über eine unsichere Beziehung; Liste und Hinweis unter dem Zeiger nennen beide Entfernungen.",
      other: "{count} Typen sind sicher betroffen, aber näher nur über eine unsichere Beziehung; Liste und Hinweis unter dem Zeiger nennen beide Entfernungen.",
    },
  },
  nearerLine: { en: "{name}: {way}", de: "{name}: {way}" },
  nearerMore: { en: { one: "And {count} more.", other: "And {count} more." }, de: { one: "Und {count} weiterer.", other: "Und {count} weitere." } },
  onlyUncertain: { en: "only through uncertain relations", de: "nur über unsichere Beziehungen" },
  impactOf: { en: "Impact: {summary}", de: "Auswirkung: {summary}" },
  notAffectedCard: { en: "Not affected: it does not depend on the selection, not even through others.", de: "Nicht betroffen: Dieser Typ hängt nicht von der Auswahl ab, auch nicht über andere." },
  stageCard: { en: "{stage}.", de: "{stage}." },
  stageCardTest: { en: "{stage} · in a test project.", de: "{stage} · in einem Testprojekt." },
  noDependents: { en: "No dependents of the selection here.", de: "Hier hängt nichts von der Auswahl ab." },
  groupLine: {
    en: { one: "{count} type here depends on the selection ({direct} direct){tests}.", other: "{count} types here depend on the selection ({direct} direct){tests}." },
    de: { one: "Hier hängt {count} Typ von der Auswahl ab ({direct} direkt){tests}.", other: "Hier hängen {count} Typen von der Auswahl ab ({direct} direkt){tests}." },
  },
  groupUncertain: { en: "{count} only through uncertain relations.", de: "{count} nur über unsichere Beziehungen." },
  uncertain: { en: "uncertain", de: "unsicher" },
  uncertainListTitle: { en: "Types reached only through uncertain relations", de: "Typen, die nur über unsichere Beziehungen erreicht werden" },
  serverLook: { en: "The server's look still gives the numbers.", de: "look auf dem Server liefert die Zahlen weiterhin." },
  impact: { en: "Impact", de: "Auswirkung" },
  directShown: { en: "1 · direct", de: "1 · direkt" },
  nearestFirst: { en: "{summary} · nearest first", de: "{summary} · nächste zuerst" },
  colName: { en: "Name", de: "Name" },
  colDistance: { en: "Distance", de: "Entfernung" },
  colTest: { en: "Test project", de: "Testprojekt" },
  colUncertain: { en: "Uncertain", de: "Unsicher" },
  colWhere: { en: "Where", de: "Wo" },
  noOther: { en: "No other type depends on the selection.", de: "Kein anderer Typ hängt von der Auswahl ab." },
  filtersHide: { en: "The filters hide every dependent.", de: "Die Filter blenden alle Abhängigen aus." },
});

const fmt = (n: number) => formatNumber(n);

// --- colours ---------------------------------------------------------------------------------------------------

/**
 * Colours of the lens on the dark ground of the dusk: the cool hue of "is used by" (`RELATION_COLORS.dependent`),
 * lighter the nearer; tests in a lilac of their own, dotted. Index 0 of `stages` is the selection.
 */
export const IMPACT_COLORS = {
  stages: ["#eaf6ff", "#5cc4ff", "#2f8fd6", "#356a92"],
  tests: ["#f3e6ff", "#d3a6ff", "#a57ad6", "#77609c"],
} as const;

/** Buildings named in the dusk besides the selection: the direct dependents that carry the reach on. */
export const IMPACT_CARRIERS_NAMED = 5;
/** Cities named with their count. */
export const IMPACT_CITIES_NAMED = 6;
/** At most this many selected buildings carry their name. */
const SELECTION_NAMED = 3;

/** What can be hidden; a setting of the view. Both shown by default. */
export interface ImpactFilter {
  tests: boolean;
  uncertain: boolean;
}

export const DEFAULT_IMPACT_FILTER: ImpactFilter = Object.freeze({ tests: true, uncertain: true }) as ImpactFilter;

/** The kinds of the focus that count for the lens; null = all. */
export function impactKinds(kinds: readonly KnownEdgeKind[] | null | undefined): KnownEdgeKind[] | null {
  return kinds && kinds.length > 0 && kinds.length < EDGE_KINDS.length ? EDGE_KINDS.filter((k) => kinds.includes(k)) : null;
}

// --- cache -------------------------------------------------------------------------------------------------------

const results = new WeakMap<CityPackage, Map<string, ImpactResult>>();
/** Results kept per package: going back and forth between a few selections costs nothing. */
const KEPT = 8;

/** The impact of a selection, computed once per package, selection and kinds (the last few are kept). */
export function impactFor(city: CityPackage | null, select: readonly string[], kinds: readonly KnownEdgeKind[] | null | undefined): ImpactResult | null {
  if (!city || city.stage !== "full") return null;
  const k = impactKinds(kinds);
  const key = `${select.join("\u0000")}|${k ? k.join(",") : "all"}`;
  let byKey = results.get(city);
  if (!byKey) results.set(city, (byKey = new Map()));
  const known = byKey.get(key);
  if (known) {
    // The most recent stays at the end.
    byKey.delete(key);
    byKey.set(key, known);
    return known;
  }
  const r = impactOf(city, select, { kinds: k });
  byKey.set(key, r);
  if (byKey.size > KEPT) byKey.delete(byKey.keys().next().value!);
  return r;
}

/** Whether a dependent is shown under the filter. */
function shownUnder(r: ImpactResult, i: number, filter: ImpactFilter): boolean {
  const b = r.bits[i]!;
  if (!filter.tests && b & ImpactBit.Test) return false;
  if (!filter.uncertain && b & ImpactBit.Uncertain) return false;
  return true;
}

// --- the city ----------------------------------------------------------------------------------------------------

const paints = new WeakMap<ImpactResult, Map<string, RelationPaint>>();

/**
 * States, colours and labels of the lens. Without relations in the package the city stays in daylight (the legend
 * says why); without a selection it turns to dusk with nothing lit, and the filter bar asks for one.
 */
export function paintImpact(city: CityPackage | null, r: ImpactResult | null, filter: ImpactFilter = DEFAULT_IMPACT_FILTER): RelationPaint {
  if (!city || city.stage !== "full" || !r || !r.available) return dayPaint();
  const fkey = `${filter.tests}|${filter.uncertain}|${localeVersion()}`;
  let byFilter = paints.get(r);
  if (!byFilter) paints.set(r, (byFilter = new Map()));
  const known = byFilter.get(fkey);
  if (known) return known;
  const n = city.nodeCount;
  // The palette rises with the strength of what it says, so the mini map shows a district in its strongest colour:
  // tests below types of the same stage, the selection last.
  const palette = [...city.palette];
  const slot: number[][] = [[], []];
  for (let s = 3; s >= 0; s--) {
    slot[1]![s] = palette.push(IMPACT_COLORS.tests[s]!) - 1;
    slot[0]![s] = palette.push(IMPACT_COLORS.stages[s]!) - 1;
  }
  const colors = Uint16Array.from(city.color);
  const states = new Uint8Array(n);
  if (r.selection.length > 0) {
    for (let i = 0; i < n; i++) {
      if (city.kind[i] !== NodeKind.Building) continue;
      const s = r.stage[i]!;
      if (s === IMPACT_SELECTED) {
        colors[i] = slot[0]![0]!;
        states[i] = NodeState.Highlighted;
        continue;
      }
      if (s === 0 || !shownUnder(r, i, filter)) {
        states[i] = NodeState.Dimmed;
        continue;
      }
      const b = r.bits[i]!;
      const test = (b & ImpactBit.Test) !== 0;
      colors[i] = slot[test ? 1 : 0]![s]!;
      // Distance 3 or more of a wide impact recedes into the dark shape of the city; everything else glows.
      let state = s === 3 && r.wide ? 0 : NodeState.Highlighted;
      if (b & ImpactBit.Uncertain) state |= NodeState.Hatched;
      else if (test) state |= NodeState.Dotted;
      states[i] = state;
    }
  }
  const paint: RelationPaint = { ...dayPaint(), daylight: "dusk", states, colors, palette, strongest: true, labels: impactLabels(city, r) };
  byFilter.set(fkey, paint);
  return paint;
}

/** "Web 20 (12 direct)": a city with its dependents outside the tests. */
export function cityCountText(city: CityPackage, g: ImpactGroup): string {
  const direct = g.stages[1]!;
  const name = labelOf(city, g.node);
  if (direct > 0 && direct < g.types) return m("cityCountSome", { name, count: g.types, direct });
  if (direct === g.types && g.types > 0) return m("cityCountAll", { name, count: g.types });
  return `${name} ${fmt(g.types)}`;
}

/** Names in the dusk: the selection, the direct dependents that carry the reach on, the cities with their counts. */
export function impactLabels(city: CityPackage, r: ImpactResult): ArcLabel[] {
  const labels: ArcLabel[] = [];
  if (r.selection.length > 0 && r.selection.length <= SELECTION_NAMED) for (const v of r.selection) labels.push({ node: v, text: labelOf(city, v), color: IMPACT_COLORS.stages[0] });
  else for (const g of r.groups.slice(0, SELECTION_NAMED)) labels.push({ node: g, text: labelOf(city, g), color: IMPACT_COLORS.stages[0] });
  for (const c of r.carriers.slice(0, IMPACT_CARRIERS_NAMED)) labels.push({ node: c.node, text: m("usedBy", { name: labelOf(city, c.node), count: c.fanIn }), color: IMPACT_COLORS.stages[1] });
  const selectedCities = new Set(r.groups.filter((g) => city.kind[g] === NodeKind.City));
  for (const g of r.cities.filter((c) => c.types > 0 && !selectedCities.has(c.node)).slice(0, IMPACT_CITIES_NAMED)) labels.push({ node: g.node, text: cityCountText(city, g), color: IMPACT_COLORS.stages[2] });
  return labels;
}

// --- legend ------------------------------------------------------------------------------------------------------

const notKnownSentence = () => m("notKnown");

/** Swatches as the city shows them at dusk: glowing as they are, a receding stage as the dark shape. */
function stageSwatch(stage: number, wide: boolean, test = false, night = false): string {
  const color = (test ? IMPACT_COLORS.tests : IMPACT_COLORS.stages)[stage]!;
  return stage === 3 && wide ? duskShown(color, 0, night) : color;
}

const RECEDE_BAR = "#6f7b8a";

/**
 * The whole legend for the panel Lenses: selection, the stages with their counts and shares, tests, the uncertain
 * ones; under it what the lens can and cannot tell, always.
 */
export function impactKey(city: CityPackage | null, r: ImpactResult | null, filter: ImpactFilter = DEFAULT_IMPACT_FILTER, night = false): LensKey {
  const title = m("title");
  if (!city || city.stage !== "full" || !r) return { title, rows: [], notes: [m("waiting")] };
  if (!r.available) return { title, rows: [], notes: [m("daylight", { sentence: capital(notKnownSentence()) })] };
  const limits = [...impactLimits()];
  if (r.selection.length === 0) return { title, rows: [], notes: [m("askKey"), ...limits] };
  const all = r.solution + r.total.tests;
  const share = (c: number) => (all > 0 ? c / all : 0);
  const rows: KeyRow[] = [];
  for (const row of impactLegend(r)) {
    if (row.kind === "selected") rows.push({ swatch: "box", color: IMPACT_COLORS.stages[0], label: row.label, detail: m("outlined"), count: row.count, title: m("selectionTitle") });
    else if (row.kind === "stage") {
      const receding = row.stage === 3 && r.wide;
      const label = capital(row.label);
      const amount = countText(row.count, share(row.count));
      rows.push({
        swatch: "box",
        color: stageSwatch(row.stage, r.wide, false, night),
        ...(receding ? { barColor: RECEDE_BAR } : {}),
        label: row.label,
        ...(receding ? { detail: m("receding") } : {}),
        count: row.count,
        share: share(row.count),
        title: row.stage === 1 ? m("stage1Title", { label, amount }) : row.stage === 2 ? m("stage2Title", { label, amount }) : `${label} · ${amount}`,
      });
    } else if (row.kind === "tests") rows.push({ swatch: "dots", color: IMPACT_COLORS.tests[1], label: row.label, detail: filter.tests ? m("dotted") : m("hidden"), count: row.count, share: share(row.count), title: m("testsTitle") });
    else rows.push({ swatch: "hatch-fill", color: IMPACT_COLORS.stages[2], label: row.label, detail: filter.uncertain ? m("hatched") : m("hidden"), count: row.count, share: share(row.count), title: m("uncertainTitle") });
  }
  const notes = [`${capital(impactSummaryText(r))}: ${impactStagesText(r)}.`];
  if (r.wide) notes.push(m("wideNote", { percent: Math.round(r.share * 100) }));
  if (r.total.nearerUncertain > 0) notes.push(m("nearerNote", { count: r.total.nearerUncertain }));
  if (r.carriers.length > 0) notes.push(m("carriedNote", { carriers: r.carriers.map((c) => m("carrier", { name: labelOf(city, c.node), count: c.fanIn })).join(", ") }));
  if (r.kinds) notes.push(m("kindsNote", { kinds: r.kinds.map((k) => KIND_WORDS[k]).join(", ") }));
  notes.push(...limits);
  return { title, rows, notes };
}

/** The legend line: the stages with their counts, tests and uncertain; "approximation" always. */
export function impactLegendLine(city: CityPackage | null, r: ImpactResult | null, night = false): LegendItem[] {
  if (!city || city.stage !== "full") return [{ swatch: "none", text: m("waitingLine") }];
  if (!r || !r.available) return [{ swatch: "none", text: notKnownSentence() }];
  if (r.selection.length === 0) return [{ swatch: "none", text: m("askLine") }];
  const s = r.total.stages;
  const items: LegendItem[] = [{ swatch: "box", color: IMPACT_COLORS.stages[0], text: m("selection") }];
  if (r.total.types + r.total.tests === 0) return [...items, { swatch: "none", text: m("nothingDepends") }];
  // The direct dependents always; the farther stages only where there are any (a small impact ends early).
  items.push({ swatch: "box", color: IMPACT_COLORS.stages[1], text: m("directCount", { count: s[1]! }) });
  if (s[2]! > 0) items.push({ swatch: "box", color: IMPACT_COLORS.stages[2], text: m("distance2Count", { count: s[2]! }) });
  if (s[3]! > 0) items.push({ swatch: "box", color: stageSwatch(3, r.wide, false, night), text: m(r.wide ? "distance3Receding" : "distance3Count", { count: s[3]! }) });
  if (r.total.tests > 0) items.push({ swatch: "dots", color: IMPACT_COLORS.tests[1], text: m("testsCount", { count: r.total.tests }) });
  if (r.total.uncertain > 0) items.push({ swatch: "hatch-fill", color: IMPACT_COLORS.stages[2], text: m("uncertainCount", { count: r.total.uncertain }) });
  items.push({ swatch: "none", text: m("approximation") });
  return items;
}

// --- filter bar --------------------------------------------------------------------------------------------------

export interface ImpactChip {
  text: string;
  title: string;
  /** What removing the chip does; absent for a chip that only informs. */
  remove?: { select: string[] } | { kinds: null } | { filter: ImpactFilter };
}

/**
 * The filter bar: the selection (each one removable), what it reaches ("41 types in 4 cities, 9 tests"),
 * tests and the uncertain ones (removable: hidden), the kinds of the focus (removable: all kinds).
 */
export function impactChips(city: CityPackage | null, select: readonly string[], r: ImpactResult | null, filter: ImpactFilter, label: (id: string) => string): ImpactChip[] {
  if (!city || city.stage !== "full" || !r) return [];
  if (!r.available) return [{ text: m("relationsNotKnown"), title: capital(notKnownSentence()) }];
  if (select.length === 0) return [{ text: m("ask"), title: m("askTitle") }];
  const chips: ImpactChip[] = select.map((id) => ({ text: label(id), title: m("removeSelection"), remove: { select: select.filter((s) => s !== id) } }));
  // "41 types in 4 cities" · "9 tests": the sentence of `show`, each part on its own chip, so the tests can go.
  const t = r.total;
  const cities = r.cities.filter((c) => c.types > 0).length;
  const reach = t.types + t.tests === 0 ? impactSummaryText(r) : t.types > 0 ? m("typesIn", { count: t.types, cities: m("cities", { count: cities }) }) : m("noTypesOutside");
  chips.push({ text: reach, title: `${capital(impactStagesText(r))}. ${impactLimits()[0]}` });
  if (t.tests > 0) {
    chips.push(
      filter.tests
        ? { text: m("testCount", { count: t.tests }), title: m("hideTests"), remove: { filter: { ...filter, tests: false } } }
        : { text: m("testsHidden"), title: m("showTests"), remove: { filter: { ...filter, tests: true } } },
    );
  }
  if (r.total.uncertain > 0) {
    chips.push(
      filter.uncertain
        ? { text: m("uncertainChip", { count: r.total.uncertain }), title: m("hideUncertain"), remove: { filter: { ...filter, uncertain: false } } }
        : { text: m("uncertainHidden"), title: m("showUncertain"), remove: { filter: { ...filter, uncertain: true } } },
    );
  }
  if (r.kinds) chips.push({ text: m("onlyKinds", { kinds: r.kinds.map((k) => KIND_WORDS[k]).join(", ") }), title: m("allKinds"), remove: { kinds: null } });
  return chips;
}

// --- card and hover --------------------------------------------------------------------------------------------

function stageWords(r: ImpactResult, i: number): string {
  const d = r.distance[i]!;
  return d === 1 ? m("usesDirectly") : m("atDistance", { distance: d });
}

/** The sign under the pointer: "distance 2 · test"; null where the lens has nothing to say. */
export function impactHover(city: CityPackage | null, r: ImpactResult | null, node: number): string | null {
  if (!city || !r || !r.available || r.selection.length === 0 || city.kind[node] !== NodeKind.Building) return null;
  const s = r.stage[node]!;
  if (s === IMPACT_SELECTED) return m("selection");
  if (s === 0) return m("notAffected");
  const b = r.bits[node]!;
  const parts = [r.distance[node] === 1 ? m("direct") : m("distance", { distance: r.distance[node]! })];
  if (b & ImpactBit.Test) parts.push(m("test"));
  if (b & ImpactBit.Uncertain) parts.push(m("onlyUncertain"));
  // Direct (or near) only through an uncertain relation, certain farther: both, so the direct use does not read as established.
  if (b & ImpactBit.NearerUncertain) parts.push(m("uncertain"), m("certainAt", { distance: r.certainDistance[node]! }));
  return parts.join(" · ");
}

/**
 * The test methods the provider maps to a selected type (`testedBy` of the type and of its members, from its details),
 * split over the impact: classes among the dependents in test projects, and classes the kinds followed do not reach.
 * Null when the model does not carry the part; undefined while the details of that type are not there yet (the card
 * then says nothing of it rather than something wrong).
 */
export function impactTestsOfDetails(city: CityPackage, r: ImpactResult | null, d: TypeDetails | null | undefined, id: string): ImpactTestTypes | null | undefined {
  if (!r || !d || d.id !== id) return undefined;
  if (!d.testsKnown) return null;
  const lists = [d.tests, ...d.members.map((x) => x.tests)];
  const tests = lists.flatMap((x) => x?.tests ?? []).map((t) => ({ testType: t.testType, testMethod: t.testMethod }));
  // A capped list counts the rest in `total`: what the card says of the mapped tests holds for the listed ones only.
  const unlisted = lists.reduce((sum, x) => sum + (x && Number.isFinite(x.total) ? Math.max(0, x.total - x.tests.length) : 0), 0);
  return impactTestTypes(city, r, tests, undefined, unlisted);
}

/** At most this many dependents are named on the card whose shortest way is uncertain while a certain one is longer. */
const NEARER_ON_CARD = 3;

/**
 * The lines of the card of the selection: what it reaches, the stages, the dependents only an uncertain relation brings
 * nearer (with the certain way the search found), and what is known of the tests. `tests`: the test methods the
 * provider maps to the selection (null: the model does not say; undefined: not known yet, no line). The reached types
 * in test projects follow the kinds; what the provider maps does not, and a mapped class the kinds do not reach is
 * named apart.
 */
function selectionLines(city: CityPackage, r: ImpactResult, tests?: ImpactTestTypes | null): string[] {
  const lines = [m("impactOf", { summary: impactSummaryText(r) }), `${capital(impactStagesText(r))}.`];
  if (r.total.nearerUncertain > 0) {
    const name = (v: number) => labelOf(city, v);
    const nearer = impactNearerRows(city, r, NEARER_ON_CARD);
    for (const x of nearer.rows) lines.push(m("nearerLine", { name: name(x.node), way: impactWay(r, x.node, name)! }));
    if (nearer.total > nearer.rows.length) lines.push(m("nearerMore", { count: nearer.total - nearer.rows.length }));
  }
  if (tests === undefined) return lines;
  if (r.total.tests > 0) lines.push(`${capital(impactTests(r, tests, (v) => labelOf(city, v)))}.`);
  else if (tests === null) lines.push(`${impactTestsUnknown()}.`);
  const outside = impactTestsOutside(city, r, tests);
  if (outside) lines.push(`${outside}.`);
  return lines;
}

/** The card of a selection of several: the impact of all of them together. */
export function impactSelectionCard(city: CityPackage | null, r: ImpactResult | null): string[] | null {
  if (!city || !r || !r.available || r.selection.length === 0) return null;
  return selectionLines(city, r);
}

/**
 * What the card says first in this lens. `mapped`: for the selected type, the test classes the provider maps to it
 * (`impactTestTypes` over its `testedBy`); null when the model does not say, undefined while its details are not known.
 */
export function impactCard(city: CityPackage | null, r: ImpactResult | null, node: number, mapped?: ImpactTestTypes | null): string[] | null {
  if (!city || !r || !r.available || r.selection.length === 0) return null;
  const kind = city.kind[node];
  if (kind === NodeKind.Building) {
    const s = r.stage[node]!;
    if (s === IMPACT_SELECTED) return selectionLines(city, r, mapped);
    if (s === 0) return [m("notAffectedCard")];
    const b = r.bits[node]!;
    const lines = [m(b & ImpactBit.Test ? "stageCardTest" : "stageCard", { stage: capital(stageWords(r, node)) })];
    // Only uncertain, or nearer only uncertain with the certain way the search found: the same words as `look`.
    const way = impactWay(r, node, (v) => labelOf(city, v));
    if (way) lines.push(way);
    return lines;
  }
  const group = (kind === NodeKind.City ? r.cities : r.districts).find((g) => g.node === node);
  if (kind !== NodeKind.City && kind !== NodeKind.District) return null;
  if (!group || group.types + group.tests === 0) return [m("noDependents")];
  const tests = group.tests > 0 ? `, ${m("testCount", { count: group.tests })}` : "";
  const lines = [m("groupLine", { count: group.types, direct: group.stages[1]!, tests })];
  if (group.uncertain > 0) lines.push(m("groupUncertain", { count: group.uncertain }));
  return lines;
}

// --- list ----------------------------------------------------------------------------------------------------

const lists = new WeakMap<ImpactResult, Map<string, ListModel>>();

/** How many rows the list has, without building it (the badge on the rail). */
export function impactRowCount(r: ImpactResult | null, filter: ImpactFilter = DEFAULT_IMPACT_FILTER): number | null {
  if (!r || !r.available) return null;
  let n = 0;
  for (let i = 0; i < r.distance.length; i++) if (r.distance[i]! > 0 && shownUnder(r, i, filter)) n++;
  return n;
}

/**
 * The list (`L`): the dependents nearest first, then by name; columns Name, Distance, Test, Uncertain, Where. Tests
 * and the uncertain ones follow the filter; the chips of the list switch it as the filter bar does. Kept per result.
 */
export function impactList(city: CityPackage | null, r: ImpactResult | null, filter: ImpactFilter = DEFAULT_IMPACT_FILTER): ListModel | null {
  if (!city || city.stage !== "full" || !r) return null;
  const key = `${filter.tests}|${filter.uncertain}|${localeVersion()}`;
  let byFilter = lists.get(r);
  if (!byFilter) lists.set(r, (byFilter = new Map()));
  const known = byFilter.get(key);
  if (known) return known;
  const chips: ListToggle[] = [
    { id: "impact:tests", label: m("tests"), on: filter.tests, title: filter.tests ? m("hideTests") : m("showTests") },
    { id: "impact:uncertain", label: m("uncertain"), on: filter.uncertain, title: m("uncertainListTitle") },
  ];
  let model: ListModel;
  if (!r.available) model = { title: capital(notKnownSentence()), columns: [], rows: [], empty: m("serverLook") };
  else if (r.selection.length === 0) model = { title: m("impact"), columns: [], rows: [], chips, empty: m("askList") };
  else {
    const byParent = new Map<number, string>();
    const where = (node: number) => {
      const p = city.parent[node]!;
      let s = byParent.get(p);
      if (s === undefined) byParent.set(p, (s = placeText(city, node)));
      return s;
    };
    const rows: ListRow[] = [];
    const testWord = m("test");
    const uncertainWord = m("uncertain");
    for (const row of impactRows(city, r, filter.tests ? "all" : "types")) {
      if (!filter.uncertain && row.bits & ImpactBit.Uncertain) continue;
      const test = (row.bits & ImpactBit.Test) !== 0;
      const uncertain = (row.bits & ImpactBit.Uncertain) !== 0;
      const nearer = (row.bits & ImpactBit.NearerUncertain) !== 0;
      rows.push({
        index: row.node,
        cells: { name: labelOf(city, row.node), distance: row.distance, test: test ? testWord : "", uncertain: uncertain ? uncertainWord : nearer ? m("nearerCell", { distance: r.certainDistance[row.node]! }) : "", where: where(row.node) },
        shown: { distance: row.distance === 1 ? m("directShown") : fmt(row.distance) },
      });
    }
    model = {
      title: m("nearestFirst", { summary: capital(impactSummaryText(r)) }),
      columns: [
        { key: "name", label: m("colName") },
        { key: "distance", label: m("colDistance"), numeric: true },
        { key: "test", label: m("colTest") },
        { key: "uncertain", label: m("colUncertain") },
        { key: "where", label: m("colWhere") },
      ],
      rows,
      chips,
      footer: `${impactStagesText(r)} · ${m("approximation")}`,
      ...(rows.length === 0 ? { empty: r.total.types + r.total.tests === 0 ? m("noOther") : m("filtersHide") } : {}),
    };
  }
  byFilter.set(key, model);
  return model;
}

/** A chip of the list toggled by its id. */
export function toggleImpactList(filter: ImpactFilter, id: string): ImpactFilter {
  if (id === "impact:tests") return { ...filter, tests: !filter.tests };
  if (id === "impact:uncertain") return { ...filter, uncertain: !filter.uncertain };
  return filter;
}
