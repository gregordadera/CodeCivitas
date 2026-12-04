/**
 * The lens "Unused": what it paints, says in the legend and lists. It has two stages, and the city package
 * decides which one is shown:
 *
 * - **Stage 2**, when the package carries the verdict of the provider's analysis (`CityPackage.usage`): likely,
 *   possible, used by tests only, kept on purpose, with reasons and doubts. That part is in `unused-verdict.ts`;
 *   the functions here hand over to it.
 * - **Stage 1** otherwise, in this file: an approximation from the type relations (`approximateUnused` in core),
 *   types no other type of the solution refers to. It is a fact, labelled as one; it never says "dead" or "likely".
 *
 * Stage 1:
 * - The city turns to dusk; everything else is dimmed, the types without incoming relations glow in a signal
 *   colour. A public one is lighter and hatched (`NodeState.Hatched`): code outside the solution may use it.
 * - With "public" switched off (a setting of the view, not of the scene) public types are dimmed like the rest.
 * - Entry points, request handlers, tests and generated code are dimmed: nothing refers to them by design.
 *
 * No DOM here, tested in Node.
 */

import {
  approximateUnused,
  hasUsage,
  linesOf,
  NodeKind,
  UnusedState,
  type CityPackage,
  type KeptElsewhere,
  type UnusedApproximation,
} from "@codecivitas/core";
import { messages } from "../i18n/i18n.js";
import { unusedSummaryL as unusedSummary } from "../i18n/core/unused.js";
import { NodeState } from "../render/types.js";
import { floorLegend, type FloorsInfo, type LegendItem, type ListModel, type ListRow } from "../ui/panels.js";
import { labelOf, placeText } from "../ui/places.js";
import type { RelationPaint } from "./relations.js";
import {
  DEFAULT_UNUSED_FILTER,
  verdictCard,
  verdictChips,
  verdictLegend,
  verdictLimits,
  verdictNotes,
  verdictPaint,
  verdictRows,
  verdictSwitches,
  type UnusedChip,
  type UnusedFilter,
  type UnusedSwitch,
} from "./unused-verdict.js";

const m = messages("lens.unused", {
  noCounts: { en: "this city package has no relation counts", de: "dieses Stadtpaket hat keine Zahlen zu Beziehungen" },
  waiting: { en: "waiting for the buildings", de: "warte auf die Gebäude" },
  noIncoming: { en: "no other type refers to it", de: "kein anderer Typ verweist darauf" },
  noIncomingPublic: { en: "the same, but public: code outside may use it", de: "ebenso, aber öffentlich: Code von außen kann ihn benutzen" },
  dimmed: { en: "dimmed: used, or not counted (entry points, tests, generated code)", de: "gedimmt: benutzt oder nicht gezählt (Einstiegspunkte, Tests, generierter Code)" },
  relationsOnly: { en: "from type relations only; reflection, DI and configuration not checked", de: "nur aus Beziehungen zwischen Typen; Reflection, DI und Konfiguration nicht geprüft" },
  notAnalysed: {
    en: { one: "{count} project not analysed: its uses are missing", other: "{count} projects not analysed: their uses are missing" },
    de: { one: "{count} Projekt nicht analysiert: Was es benutzt, fehlt", other: "{count} Projekte nicht analysiert: Was sie benutzen, fehlt" },
  },
  public: { en: "public", de: "öffentlich" },
  notPublic: { en: "not public", de: "nicht öffentlich" },
  title: {
    en: { one: "{count} type without incoming relations · about {lines} lines", other: "{count} types without incoming relations · about {lines} lines" },
    de: { one: "{count} Typ ohne eingehende Beziehungen · etwa {lines} Zeilen", other: "{count} Typen ohne eingehende Beziehungen · etwa {lines} Zeilen" },
  },
  colName: { en: "Name", de: "Name" },
  colWhere: { en: "Where", de: "Wo" },
  colAccess: { en: "Access", de: "Zugriff" },
  colLines: { en: "Lines", de: "Zeilen" },
  reasonNoIncoming: { en: "No other type in the solution refers to it.", de: "Kein anderer Typ in der Solution verweist darauf." },
  reasonPublic: { en: "No other type in the solution refers to it. It is public: code outside may use it.", de: "Kein anderer Typ in der Solution verweist darauf. Er ist öffentlich: Code von außen kann ihn benutzen." },
  reasonNotCounted: { en: "Nothing refers to it, as expected for an entry point, a test or generated code.", de: "Nichts verweist darauf, wie bei einem Einstiegspunkt, einem Test oder generiertem Code zu erwarten." },
  usedBy: { en: { one: "Used by {count} type.", other: "Used by {count} types." }, de: { one: "Benutzt von {count} Typ.", other: "Benutzt von {count} Typen." } },
  factTitle: { en: "A fact from the type relations of the model, not a verdict", de: "Eine Tatsache aus den Beziehungen der Typen im Modell, kein Urteil" },
  publicHidden: { en: "public types hidden", de: "öffentliche Typen ausgeblendet" },
  showPublic: { en: "Show public types again", de: "Öffentliche Typen wieder zeigen" },
  publicSwitch: { en: "Public types", de: "Öffentliche Typen" },
  publicSwitchTitle: { en: "Show public types without incoming relations: code outside the solution may use them", de: "Öffentliche Typen ohne eingehende Beziehungen zeigen: Code außerhalb der Solution kann sie benutzen" },
  notCounted: {
    en: { one: "{summary}. Not counted: {count} entry point, test or generated type.", other: "{summary}. Not counted: {count} entry points, tests and generated types." },
    de: { one: "{summary}. Nicht gezählt: {count} Einstiegspunkt, Test oder generierter Typ.", other: "{summary}. Nicht gezählt: {count} Einstiegspunkte, Tests und generierte Typen." },
  },
  stage1: {
    en: "Without an analysis of use, the lens shows a fact from the type relations of the model: nothing in the solution refers to these types. It does not see reflection, dependency injection by scanning, names in configuration, or islands of types that only use each other. A model with an analysis of use (usage) shows likely and possible candidates instead.",
    de: "Ohne Nutzungsanalyse zeigt die Linse eine Tatsache aus den Beziehungen der Typen im Modell: Nichts in der Solution verweist auf diese Typen. Sie sieht keine Reflection, keine Dependency Injection per Scan, keine Namen in der Konfiguration und keine Inseln von Typen, die nur einander benutzen. Ein Modell mit einer Nutzungsanalyse (usage) zeigt stattdessen wahrscheinliche und mögliche Kandidaten.",
  },
});

export { DEFAULT_UNUSED_FILTER, type UnusedChip, type UnusedFilter, type UnusedSwitch };

export const UNUSED_COLORS = {
  /** No incoming relations, not public. */
  noIncoming: "#ff6b5b",
  /** No incoming relations, public: lighter, and hatched. */
  noIncomingPublic: "#ffb3a7",
} as const;

/** The approximation of a package, kept per package: the lens, the legend, the list and the bar all ask for it. */
const cache = new WeakMap<CityPackage, UnusedApproximation | null>();
export function unusedOf(city: CityPackage | null): UnusedApproximation | null {
  if (!city) return null;
  if (!cache.has(city)) cache.set(city, approximateUnused(city));
  return cache.get(city)!;
}

/** Which stage the lens shows for a package: 2 with the verdict of an analysis, 1 with relation counts, else none. */
export function unusedStage(city: CityPackage | null): 0 | 1 | 2 {
  return hasUsage(city) ? 2 : unusedOf(city) ? 1 : 0;
}

const shown = (state: number, filter: UnusedFilter) => state === UnusedState.NoIncoming || (state === UnusedState.NoIncomingPublic && filter.showPublic);

/**
 * States, colours and daylight of the lens. Without fan-in in the package the city stays as it is. `kept` names
 * what the user keeps outside the model (stage 2).
 */
export function paintUnused(city: CityPackage | null, filter: UnusedFilter = DEFAULT_UNUSED_FILTER, kept?: KeptElsewhere): RelationPaint {
  const paint: RelationPaint = { mode: "off", daylight: "dusk", states: null, colors: null, palette: undefined, arcs: [], labels: [], incoming: 0, outgoing: 0, truncated: false };
  const verdict = verdictPaint(city, filter, kept);
  if (verdict) return { ...paint, ...verdict };
  const a = unusedOf(city);
  if (!city || !a) return paint;
  const n = city.nodeCount;
  const base = city.palette.length;
  const palette = [...city.palette, UNUSED_COLORS.noIncoming, UNUSED_COLORS.noIncomingPublic];
  const colors = Uint16Array.from(city.color);
  const states = new Uint8Array(n);
  for (let i = 1; i < n; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const s = a.state[i]!;
    if (!shown(s, filter)) {
      states[i] = NodeState.Dimmed;
      continue;
    }
    const isPublic = s === UnusedState.NoIncomingPublic;
    colors[i] = base + (isPublic ? 1 : 0);
    states[i] = NodeState.Highlighted | (isPublic ? NodeState.Hatched : 0);
  }
  paint.states = states;
  paint.colors = colors;
  paint.palette = palette;
  return paint;
}

/**
 * The legend of the lens. Stage 1: what the colours mean, what is not counted, and that it is a fact from relations
 * only. Stage 2: the levels of confidence, what is not judged, and where the verdict comes from. `floors`: an opened
 * building is on screen, its floors come first.
 */
export function unusedLegend(city: CityPackage | null, filter: UnusedFilter = DEFAULT_UNUSED_FILTER, kept?: KeptElsewhere, floors?: FloorsInfo | null): LegendItem[] {
  const first = floors ? floorLegend(floors) : [];
  if (hasUsage(city)) return [...first, ...verdictLegend(city, filter, kept)];
  const a = unusedOf(city);
  if (!a) return [{ swatch: "none", text: city?.stage === "full" ? m("noCounts") : m("waiting") }];
  const items: LegendItem[] = [...first, { swatch: "box", color: UNUSED_COLORS.noIncoming, text: m("noIncoming") }];
  if (filter.showPublic) items.push({ swatch: "hatch", color: UNUSED_COLORS.noIncomingPublic, text: m("noIncomingPublic") });
  items.push({ swatch: "none", text: m("dimmed") }, { swatch: "none", text: m("relationsOnly") });
  if (a.notAnalysed > 0) items.push({ swatch: "outline", text: m("notAnalysed", { count: a.notAnalysed }) });
  return items;
}

/** The list of the lens. Stage 1: the types without incoming relations, largest first. Stage 2: the candidates. */
export function unusedRows(city: CityPackage | null, filter: UnusedFilter = DEFAULT_UNUSED_FILTER, kept?: KeptElsewhere): ListModel | null {
  if (hasUsage(city)) return verdictRows(city, filter, kept);
  const a = unusedOf(city);
  if (!city || !a) return null;
  const rows: ListRow[] = [];
  for (let i = 1; i < city.nodeCount; i++) {
    const s = a.state[i]!;
    if (!shown(s, filter)) continue;
    rows.push({
      index: i,
      cells: {
        name: labelOf(city, i),
        where: placeText(city, i),
        access: s === UnusedState.NoIncomingPublic ? m("public") : m("notPublic"),
        lines: linesOf(city, i) ?? 0,
      },
    });
  }
  rows.sort((x, y) => (y.cells.lines as number) - (x.cells.lines as number) || String(x.cells.name).localeCompare(String(y.cells.name)));
  const total = rows.length;
  const lines = rows.reduce((s, r) => s + (r.cells.lines as number), 0);
  return {
    title: m("title", { count: total, lines }),
    columns: [
      { key: "name", label: m("colName") },
      { key: "where", label: m("colWhere") },
      { key: "access", label: m("colAccess") },
      { key: "lines", label: m("colLines"), numeric: true },
    ],
    rows,
  };
}

/** Stage 1: one line of the selection card, why the building glows, or why it does not. */
export function unusedReason(city: CityPackage | null, node: number): string | null {
  const a = unusedOf(city);
  if (!city || !a || city.kind[node] !== NodeKind.Building) return null;
  switch (a.state[node]) {
    case UnusedState.NoIncoming:
      return m("reasonNoIncoming");
    case UnusedState.NoIncomingPublic:
      return m("reasonPublic");
    case UnusedState.NotCounted:
      return m("reasonNotCounted");
    default:
      return m("usedBy", { count: city.fanIn?.[node] ?? 0 });
  }
}

/**
 * What the selection card says first in this lens: the first line is the statement, the others explain it. Stage 2
 * gives the verdict with a sentence per reason and doubt; stage 1 its one sentence. Null when there is nothing to say.
 */
export function unusedCard(city: CityPackage | null, node: number, kept?: KeptElsewhere): string[] | null {
  if (hasUsage(city)) return verdictCard(city, node, kept);
  const reason = unusedReason(city, node);
  return reason === null ? null : [reason];
}

/** The chips of the filter bar: what the lens counts, and every restriction with its way back. */
export function unusedChips(city: CityPackage | null, filter: UnusedFilter = DEFAULT_UNUSED_FILTER, kept?: KeptElsewhere): UnusedChip[] {
  if (hasUsage(city)) return verdictChips(city, filter, kept);
  const a = unusedOf(city);
  if (!a) return [];
  const chips: UnusedChip[] = [{ text: unusedSummary(a), title: m("factTitle") }];
  if (!filter.showPublic) chips.push({ text: m("publicHidden"), title: m("showPublic"), without: { ...filter, showPublic: true } });
  return chips;
}

/** The switches of the lens for its panel and the command palette. */
export function unusedSwitches(city: CityPackage | null, filter: UnusedFilter = DEFAULT_UNUSED_FILTER): UnusedSwitch[] {
  if (hasUsage(city)) return verdictSwitches(filter);
  return [{ label: m("publicSwitch"), title: m("publicSwitchTitle"), on: filter.showPublic, next: { ...filter, showPublic: !filter.showPublic }, kind: "check" }];
}

/** The limits of the usage analysis, folded under the notes (stage 2); null at stage 1 or without limits. */
export const unusedLimits = (city: CityPackage | null) => verdictLimits(city);

/** What the panel of the lens says under its switches: the counts, and what the stage on screen can and cannot see. */
export function unusedNotes(city: CityPackage | null, kept?: KeptElsewhere): string[] {
  if (hasUsage(city)) return verdictNotes(city, kept);
  const a = unusedOf(city);
  const out: string[] = [];
  if (a) out.push(m("notCounted", { summary: unusedSummary(a), count: a.notCounted }));
  out.push(m("stage1"));
  return out;
}
